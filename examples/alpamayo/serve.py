"""Optional localhost inference service for the pinned Alpamayo MLX visual-question model."""
import argparse
import asyncio
import base64
import binascii
import hashlib
import io
import json
import os
import re
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from contextlib import asynccontextmanager
from importlib.metadata import distribution
from pathlib import Path

# The checkpoint and its processor must already be present on the operator's Mac.
os.environ["HF_HUB_OFFLINE"] = "1"
os.environ["HF_HUB_DISABLE_TELEMETRY"] = "1"

import numpy as np
import uvicorn
from PIL import Image, UnidentifiedImageError
from starlette.applications import Starlette
from starlette.middleware.base import BaseHTTPMiddleware
from starlette.requests import ClientDisconnect, Request
from starlette.responses import JSONResponse
from starlette.routing import Route

MODEL = "alpamayo2-edge-mlx-vqa"
CHECKPOINT = "d28c8413421fbb05d17a2e9d009bc453da5c6de2"
RUNTIME = "43893667449fd5cdc621a8c8da3624ce014f202f"
HOST = "127.0.0.1:8791"
CAMERAS = {"front-left": 0, "front-wide": 1, "front-right": 2,
           "rear-left": 3, "rear-right": 5, "front-telephoto": 6}
LABEL = re.compile(r"Frame ([1-9][0-9]?)(?: · ([0-9]{1,8}) ms)?(?: · ([A-Za-z0-9][A-Za-z0-9 _-]{0,31}))?")
MAX_BODY = 44 * 1024 * 1024
WEIGHTS = {
    "model.safetensors": "fd8d593d5bacac7d52a714d35f437fcda89059d5ac5cbbfce455459a9c1eebe6",
    "model.safetensors.index.json": "bba45e509e1e39f031f0df404e94acab74845caead1c2aa25b7c2a01fbf7d05c",
    "config.json": "f10de6dc378413a68389151bce08595cac79dab8eedf5c3f8b91051f781d1021",
    "generation_config.json": "f8b2a6b0e5c1da79970bdbc00de8943643f8d865f9670452f69a19b8a582807f",
    "processor_config.json": "a948fca6731cde35e0e0a011a2450745fb7084bbfbbf90da4152fff76a90bdc7",
    "tokenizer.json": "06a854e66144d6675e604d22ccb5a39c35645d5caf651dee9ec78f5aa28ff615",
    "tokenizer_config.json": "d58bf4bcb16c6e7815bfb8a0d2055f669d2142f64f38cf2935a3e3a3b334b308",
    "chat_template.jinja": "66787822a0a95a11de0cb957d67b65b26ac0df948dbd409c404dba132d100cd9",
}
CAPABILITY = {"protocol": 1, "operation": "scene-vqa", "checkpoint": CHECKPOINT, "runtime": RUNTIME,
              "ready": True, "inputs": ["image", "six-camera-four-frame"]}


class InvalidRequest(ValueError):
    """Safe recovery detail suitable for an operator."""


def require(test, message):
    if not test:
        raise InvalidRequest(message)


def valid_text(value):
    return isinstance(value, str) and 0 < len(value.strip()) and len(value) <= 16000


def frame_image(part):
    require(isinstance(part, dict) and part.get("type") == "image_url"
            and isinstance(part.get("image_url"), dict), "Expected an inline JPEG frame.")
    url = part["image_url"].get("url")
    prefix = "data:image/jpeg;base64,"
    require(isinstance(url, str) and url.startswith(prefix) and len(url) <= 10_000_000,
            "Send an inline JPEG containing the captured pixels.")
    try:
        raw = base64.b64decode(url[len(prefix):], validate=True)
        require(len(raw) <= 7 * 1024 * 1024, "Choose a smaller frame.")
        with Image.open(io.BytesIO(raw), formats=["JPEG"]) as image:
            require(max(image.size) <= 1280 and min(image.size) >= 1, "Limit each frame to 1280 px per side.")
            return image.convert("RGB"), len(raw)
    except (binascii.Error, UnidentifiedImageError, OSError, Image.DecompressionBombError):
        raise InvalidRequest("The JPEG could not be decoded. Reattach its source.") from None


def unpack(body):
    require(isinstance(body, dict) and not set(body) - {"model", "messages", "max_tokens", "stream"},
            "Use a visual question with default greedy sampling and a text response.")
    require(body.get("model") == MODEL and body.get("stream", False) is False, "Choose the local scene VQA model.")
    limit = body.get("max_tokens", 128)
    require(type(limit) is int and 1 <= limit <= 512, "Set the output budget between 1 and 512 tokens.")
    turns = body.get("messages")
    require(isinstance(turns, list) and 1 <= len(turns) <= 2 and all(isinstance(t, dict) for t in turns),
            "Send one question with an optional system instruction.")
    system = "Answer the visual question from the supplied images."
    if len(turns) == 2:
        system = turns[0].get("content")
        require(turns[0].get("role") == "system" and valid_text(system), "Use one plain-text system instruction.")
    parts = turns[-1].get("content")
    require(turns[-1].get("role") == "user" and isinstance(parts, list) and len(parts) in (3, 49),
            "Attach one image or four synchronized frames from each of the six cameras.")
    require(isinstance(parts[0], dict) and parts[0].get("type") == "text" and valid_text(parts[0].get("text")),
            "Enter a scene question of up to 16000 characters.")
    images, labels, times, cameras = [], [], [], []
    total = 0
    for i in range(1, len(parts), 2):
        label = parts[i]
        require(isinstance(label, dict) and label.get("type") == "text" and isinstance(label.get("text"), str),
                "Label each frame and include the capture time for multi-camera evidence.")
        match = LABEL.fullmatch(label["text"])
        require(match and int(match[1]) == len(images) + 1, "Use ordered frame numbers and valid camera labels.")
        ts, camera = match[2], match[3]
        require(ts is None or int(ts) <= 86_400_000, "Use a capture timestamp within one day.")
        if len(parts) == 49:
            require(ts is not None and camera in CAMERAS, "Each rig frame needs a recognized camera and time.")
            times.append(int(ts))
            cameras.append(CAMERAS[camera])
        image, size = frame_image(parts[i + 1])
        total += size
        require(total <= 32 * 1024 * 1024, "Reduce the total size of the attached images.")
        require(not images or image.size == images[0].size, "Use matching frame dimensions across the rig.")
        images.append(image)
        labels.append(label["text"])
    if len(images) == 24:
        require(len(set(times)) == 4 and len(set(zip(cameras, times))) == 24
                and Counter(cameras) == {c: 4 for c in CAMERAS.values()},
                "Use the same four distinct capture times for each of the six cameras.")
        require(list(zip(cameras, times)) == sorted(zip(cameras, times)),
                "Order the rig by front-left, front-wide, front-right, rear-left, rear-right, "
                "front-telephoto, with each camera's four frames in ascending timestamp order.")
    return system, parts[0]["text"], images, labels, times, cameras, limit


def single(model, processor, system, question, image, label, limit):
    from mlx_vlm import generate
    messages = [{"role": "system", "content": [{"type": "text", "text": system}]},
                {"role": "user", "content": [{"type": "text", "text": question},
                                            {"type": "text", "text": label}, {"type": "image"}]}]
    prompt = processor.tokenizer.apply_chat_template(messages, tokenize=False, enable_thinking=False, add_generation_prompt=True)
    result = generate(model, processor, prompt, image=[image], temperature=0.0, max_tokens=limit)
    return result.text.removeprefix("<think></think>").strip(), {
        "prompt_tokens": result.prompt_tokens, "completion_tokens": result.generation_tokens,
        "total_tokens": result.prompt_tokens + result.generation_tokens}


def rig_answer(model, processor, images, times, cameras, system, question, limit):
    # Native VQA groups cameras, sorts each group's times, and shows seconds
    # relative to the final capture, rounded to 0.1 s. unpack() requires that
    # ordering before dispatch; this compact key retains exact source times.
    capture_times = ", ".join(map(str, times[:4]))
    frame_key = ("The 24 images are DASH frames 1 through 24 in display order: four each from "
                 "front-left, front-wide, front-right, rear-left, rear-right, then front-telephoto. "
                 f"For each camera the timestamps in milliseconds are {capture_times}. "
                 "The native camera timers are relative to the last timestamp.")
    sample = {"image_frames": np.stack([np.asarray(image).transpose(2, 0, 1) for image in images]),
              "camera_indices": np.array(cameras), "absolute_timestamps": np.array(times) * 1000,
              "system_prompt": system + " " + frame_key}
    return model.generate_vqa(sample, processor, question, max_new_tokens=limit)


def load_native(path):
    from mlx_vlm import load
    provenance = json.loads(distribution("mlx-vlm").read_text("direct_url.json") or "{}")
    if provenance.get("vcs_info", {}).get("commit_id") != RUNTIME:
        raise RuntimeError("Install the pinned mlx-vla Git revision from the example guide.")
    for name, expected in WEIGHTS.items():
        with (path / name).open("rb") as source:
            if hashlib.file_digest(source, "sha256").hexdigest() != expected:
                raise RuntimeError(f"The checkpoint file {name} differs from the supported revision.")
    model, processor = load(str(path), trust_remote_code=False)
    if model.config.model_type != "alpamayo2_edge":
        raise RuntimeError("Unexpected native model architecture.")
    response, _ = single(model, processor, "Describe the image.", "What is the dominant color? One word.",
                         Image.new("RGB", (320, 192), "red"), "Frame 1", 16)
    if not re.search(r"\bred\b", response, re.IGNORECASE):
        raise RuntimeError("Native single-image self-check failed; the endpoint is unavailable.")
    sample_image = Image.new("RGB", (320, 192), "green")
    rig = rig_answer(model, processor, [sample_image] * 24, [0, 100, 200, 300] * 6,
                     [c for c in CAMERAS.values() for _ in range(4)], "Describe the images.",
                     "Which color fills the images? One word.", 16)
    if not re.search(r"\bgreen\b", rig, re.IGNORECASE):
        raise RuntimeError("Native 24-frame self-check failed; the endpoint is unavailable.")
    return model, processor


def completion(native, payload):
    system, question, images, labels, times, cameras, limit = unpack(json.loads(payload))
    model, processor = native
    usage = None
    if len(images) == 1:
        answer, usage = single(model, processor, system, question, images[0], labels[0], limit)
    else:
        answer = rig_answer(model, processor, images, times, cameras, system, question, limit)
    if not answer.strip():
        raise RuntimeError("Native model returned no answer.")
    result = {"object": "chat.completion", "model": MODEL, "choices": [
        {"index": 0, "message": {"role": "assistant", "content": answer}, "finish_reason": None}]}
    if usage is not None:
        result["usage"] = usage
    return result


def error(status, message):
    return JSONResponse({"error": {"message": message}}, status_code=status)


def app_for(path):
    # One worker owns all Metal calls. Concurrent requests receive a busy response
    # before their image payloads are buffered. Discovery stays responsive.
    worker = ThreadPoolExecutor(max_workers=1)
    busy = asyncio.Lock()

    @asynccontextmanager
    async def lifespan(app):
        try:
            app.state.native = await asyncio.get_running_loop().run_in_executor(worker, load_native, path)
            yield
        finally:
            worker.shutdown(wait=True, cancel_futures=True)

    async def models(request):
        return JSONResponse({"object": "list", "data": [{"id": MODEL, "object": "model",
                            "owned_by": "local-mlx-vqa", "dash_visual": CAPABILITY}]})

    async def chat(request: Request):
        if request.headers.get("content-type", "").split(";")[0] != "application/json":
            return error(415, "Send application/json.")
        length = request.headers.get("content-length", "")
        if not re.fullmatch(r"[0-9]{1,8}", length) or not 0 < int(length) <= MAX_BODY:
            return error(413, "Send a sized request within the visual evidence limit.")
        if busy.locked():
            return error(429, "The local VQA model is answering another question.")
        await busy.acquire()
        inference = None
        try:
            raw = bytearray()
            async with asyncio.timeout(20):
                async for chunk in request.stream():
                    if len(raw) + len(chunk) > int(length):
                        return error(413, "The body exceeds its announced size.")
                    raw.extend(chunk)
            if len(raw) != int(length):
                return error(400, "Incomplete visual request.")
            inference = asyncio.get_running_loop().run_in_executor(worker, completion, request.app.state.native, raw)
            # The native generation is non-cancellable. Keep its slot until it
            # completes even if the HTTP request is cancelled or disconnected.
            def release_slot(finished):
                busy.release()
                if not finished.cancelled():
                    finished.exception()  # Retrieve native failures even after client cancellation.
            inference.add_done_callback(release_slot)
            return JSONResponse(await asyncio.shield(inference))
        except (TimeoutError, ClientDisconnect):
            return error(408, "The upload did not complete. Reattach the evidence.")
        except (json.JSONDecodeError, UnicodeDecodeError, RecursionError):
            return error(400, "The request is not valid JSON.")
        except InvalidRequest as exc:
            return error(400, str(exc))
        except Exception:
            return error(500, "Local MLX scene inference failed. Check the service and frame dimensions.")
        finally:
            if inference is None:
                busy.release()

    app = Starlette(routes=[Route("/v1/models", models), Route("/v1/chat/completions", chat, methods=["POST"])],
                    lifespan=lifespan)

    async def local_only(request, call_next):
        if request.headers.get("host") != HOST or "origin" in request.headers or request.headers.get("sec-fetch-site"):
            return error(403, "This endpoint accepts local desktop clients only.")
        return await call_next(request)
    app.add_middleware(BaseHTTPMiddleware, dispatch=local_only)
    return app


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Serve the verified Alpamayo checkpoint on 127.0.0.1:8791.")
    parser.add_argument("weights", type=Path, help="Local directory containing the supported Q4 snapshot.")
    uvicorn.run(app_for(parser.parse_args().weights.expanduser().resolve()), host="127.0.0.1", port=8791,
                access_log=False, proxy_headers=False, limit_concurrency=12)
