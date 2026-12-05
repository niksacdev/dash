"""Exercise the running example with synthetic images only."""
import base64
import copy
import io
import re
import json
from urllib.error import HTTPError
from urllib.request import ProxyHandler, Request, build_opener

from PIL import Image, ImageDraw

URL = "http://127.0.0.1:8791/v1/"
MODEL = "alpamayo2-edge-mlx-vqa"
CAMERAS = ["front-left", "front-wide", "front-right", "rear-left", "rear-right", "front-telephoto"]
local = build_opener(ProxyHandler({}))


def request(path, payload=None, extra=None):
    data = json.dumps(payload).encode() if payload is not None else None
    headers = {"Content-Type": "application/json", **(extra or {})}
    try:
        with local.open(Request(URL + path, data=data, headers=headers), timeout=90) as response:
            return response.status, json.load(response)
    except HTTPError as err:
        return err.code, json.load(err)


def encoded_image(image):
    buffer = io.BytesIO()
    image.save(buffer, format="JPEG", quality=90)
    data = base64.b64encode(buffer.getvalue()).decode("ascii")
    return {"type": "image_url", "image_url": {"url": f"data:image/jpeg;base64,{data}"}}


def synthetic_signal(color, camera, frame):
    image = Image.new("RGB", (384, 224), (175, 208, 229))
    draw = ImageDraw.Draw(image)
    draw.rectangle((0, 152, 383, 223), fill=(74, 74, 82))
    draw.rectangle((197, 110, 204, 202), fill="gray")
    draw.rectangle((162, 14, 237, 145), fill="black")
    for i, lamp in enumerate(("red", "yellow", "green")):
        y = 18 + i * 41
        fill = ("lime" if lamp == "green" else lamp) if lamp == color else (39, 39, 43)
        draw.ellipse((181, y, 217, y + 36), fill=fill)
    # Distinct synthetic observation in each camera/time slot.
    draw.rectangle((4 + camera * 2, 199 + frame * 3, 13 + camera * 2, 202 + frame * 3), fill="white")
    return image


def body(color, rig):
    prompt = ("Which color is illuminated on the traffic light?" if rig else "What is the dominant color?")
    parts = [{"type": "text", "text": prompt + " Answer with only its color."}]
    if rig:
        for index, camera in enumerate(CAMERAS):
            for t in range(4):
                parts.append({"type": "text", "text": f"Frame {1 + index * 4 + t} · {t * 100} ms · {camera}"})
                parts.append(encoded_image(synthetic_signal(color, index, t)))
    else:
        parts += [{"type": "text", "text": "Frame 1"}, encoded_image(Image.new("RGB", (320, 192), color))]
    return {"model": MODEL, "stream": False, "max_tokens": 16, "messages": [
        {"role": "system", "content": "Describe only the visible scene."}, {"role": "user", "content": parts}]}


def localized_signal():
    payload = body("red", True)
    parts = payload["messages"][-1]["content"]
    parts[0]["text"] = "Which supplied frame contains the only illuminated green light? Reply with its Frame number."
    times = [1001, 1021, 1043, 1104]
    for i in range(24):
        cam, t = divmod(i, 4)
        parts[1 + 2 * i]["text"] = f"Frame {i+1} · {times[t]} ms · {CAMERAS[cam]}"
    # Four nearly coincident capture times; the native display rounds several
    # of them to -0.1 s. Only rear-left at 1021 ms (#14) has a green lamp.
    parts[2 + 2 * 13] = encoded_image(synthetic_signal("green", 3, 1))
    return payload


def check_native_frame_mapping(payload):
    import numpy as np
    from serve import completion

    class Recorder:
        def generate_vqa(self, sample, processor, indexed, max_new_tokens):
            parts = payload["messages"][-1]["content"]
            assert indexed == parts[0]["text"]
            prefix = payload["messages"][0]["content"] + " "
            assert sample["system_prompt"].startswith(prefix)
            key = sample["system_prompt"].removeprefix(prefix)
            assert ("DASH frames 1 through 24 in display order: four each from front-left, front-wide, "
                    "front-right, rear-left, rear-right, then front-telephoto.") in key
            assert "timestamps in milliseconds are 1001, 1021, 1043, 1104." in key
            assert "relative to the last timestamp." in key
            assert sample["image_frames"].shape == (24, 3, 224, 384)
            for i, (camera, micros) in enumerate(zip(sample["camera_indices"], sample["absolute_timestamps"])):
                assert int(camera) == [0, 1, 2, 3, 5, 6][i // 4]
                assert micros == [1001, 1021, 1043, 1104][i % 4] * 1000
                supplied = f"Frame {i+1} · {micros // 1000} ms · {CAMERAS[i // 4]}"
                assert parts[1+2*i]["text"] == supplied
            # Independent pixel read at the center of the bottom lamp.
            green = sample["image_frames"][:, :, 118, 199]
            assert np.flatnonzero(green[:, 1].astype(int) - green[:, 0] > 120).tolist() == [13]
            return "recorded"

    completion((Recorder(), None), json.dumps(payload).encode())


def check():
    path = "chat/completions"
    status, models = request("models")
    assert status == 200 and models["data"][0]["id"] == MODEL
    assert request("models", extra={"Host": "example.invalid"})[0] == 403
    assert request("models", extra={"Origin": "http://example.invalid"})[0] == 403
    case = body("red", False)
    assert request(path, {**case, "model": "other"})[0] == 400
    assert request(path, {**case, "temperature": 1})[0] == 400
    assert request(path, {**case, "response_format": {"type": "json_schema"}})[0] == 400
    assert request(path, {**case, "max_tokens": 513})[0] == 400
    remote = copy.deepcopy(case)
    remote["messages"][-1]["content"][2]["image_url"]["url"] = "https://example.invalid/photo.jpg"
    assert request(path, remote)[0] == 400
    malformed = body("red", True)
    malformed["messages"][-1]["content"][3]["text"] = "Frame 2 · 0 ms · front-left"
    assert request(path, malformed)[0] == 400
    localized = localized_signal()
    shuffled = copy.deepcopy(localized)
    parts = shuffled["messages"][-1]["content"]
    parts[1:5] = parts[3:5] + parts[1:3]
    for i in range(24):
        label = parts[1 + 2 * i]
        label["text"] = re.sub(r"^Frame [0-9]+", f"Frame {i+1}", label["text"])
    status, refusal = request(path, shuffled)
    assert status == 400 and "Order the rig" in refusal["error"]["message"]
    check_native_frame_mapping(localized)
    for rig in (False, True):
        for color in ("red", "green"):
            status, response = request(path, body(color, rig))
            assert status == 200 and response.get("model") == MODEL, (status, response.get("error"))
            answer = response["choices"][0]["message"]["content"].strip().lower().strip(".")
            assert answer == color, (color, answer)
            assert response["choices"][0]["finish_reason"] is None
            if rig:
                assert "usage" not in response
            else:
                assert response["usage"]["prompt_tokens"] > 0 and response["usage"]["completion_tokens"] > 0
            print(f"{'24-frame rig' if rig else 'Single image'}: {color} → {answer}", flush=True)
    status, observation = request(path, localized)
    assert status == 200 and observation["model"] == MODEL
    # Model accuracy is a measured outcome, separate from verified delivery.
    observed = observation["choices"][0]["message"]["content"].strip()
    assert observed
    print(f"Frame attribution: expected Frame 14; model returned {observed!r}.")
    print("Local visual transport checks passed.")


if __name__ == "__main__":
    check()
