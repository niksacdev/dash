# NVIDIA Alpamayo 2 Edge on Apple Silicon

This optional service answers scene questions with a local community Q4 conversion of NVIDIA Alpamayo 2 Edge. Use it to compare what two models observe in identical pictures. DASH connects to it through its loopback model endpoint. The Python process owns the native MLX model and exits when you stop it. The service has no vehicle, trajectory, tool or actuator interface.

## Start the service

On an Apple Silicon Mac, install Python 3.12 and uv, then run these commands from the DASH repository. The isolated runtime occupied about 790 MiB on the verification Mac. The checkpoint needs another 2.2 GB if you have not already downloaded it. The runtime source is pinned to its tested Git revision. [Community checkpoint](https://huggingface.co/Safman/Alpamayo2-Edge-MLX-q4/tree/d28c8413421fbb05d17a2e9d009bc453da5c6de2) · [Native visual-question implementation](https://github.com/SMJD11/mlx-vla/blob/43893667449fd5cdc621a8c8da3624ce014f202f/mlx_vlm/models/alpamayo2_edge/alpamayo2_edge.py)

```sh
uv venv --python 3.12 ~/.local/share/dash/alpamayo-venv
uv pip install --python ~/.local/share/dash/alpamayo-venv/bin/python \
  'mlx-vlm @ git+https://github.com/SMJD11/mlx-vla.git@43893667449fd5cdc621a8c8da3624ce014f202f' \
  'mlx==0.32.5' 'transformers==5.26.0' 'pillow==13.0.0' 'starlette==1.10.0' 'uvicorn==0.55.0'
```

If that snapshot is already in your LM Studio library, reuse the local directory. Otherwise download it explicitly and review the publisher's terms.

```sh
~/.local/share/dash/alpamayo-venv/bin/hf download Safman/Alpamayo2-Edge-MLX-q4 \
  --revision d28c8413421fbb05d17a2e9d009bc453da5c6de2 \
  --local-dir ~/.lmstudio/models/Safman/Alpamayo2-Edge-MLX-q4
```

```sh
~/.local/share/dash/alpamayo-venv/bin/python examples/alpamayo/serve.py \
  ~/.lmstudio/models/Safman/Alpamayo2-Edge-MLX-q4
```

Wait for the startup self-check. The service verifies the runtime revision, the checkpoint files and native answers for both a single synthetic image and a 24-frame synthetic rig. It binds to `127.0.0.1:8791` and runs inference offline. Any local desktop process can access this port. Keep it on the Mac's loopback interface. Stop the process with Ctrl+C to release the model. Starting this example leaves LM Studio in control of its own loaded models.

## Compare observations

Attach one image and ask a question with an observable answer. For a synchronized six-camera capture, label four frames for each of `front-left`, `front-wide`, `front-right`, `rear-left`, `rear-right` and `front-telephoto`, in that order. Put each camera's four frames in ascending time order. Use the same four distinct millisecond timestamps and matching image dimensions for every camera.

The native VQA processor groups images by camera and shows capture times relative to the final instant, rounded to tenths of a second. DASH sends the canonical order unchanged to both candidates. The bridge appends a compact capture key to the system instruction. It identifies the six successive four-frame groups, lists their four exact source timestamps, and explains the native relative-time origin. The submitted question stays intact. This keeps closely spaced frames addressable even when the native time labels round to the same value. A short clip from one camera supplies a different input shape. Pick a compatible candidate for that case.

Use plain-text output with default greedy decoding and an output budget of 1–512 tokens. Each request accepts one user question and an optional system instruction. The native single-image path reports counted input and output tokens. The synchronized-rig VQA call returns answer text only. The service leaves stop reasons and any missing usage measurements unknown.

In a second terminal, verify the running service with synthetic controls. The test also checks missing capture slots, invalid parameters, rejection of remote image URLs and browser-origin requests.

```sh
~/.local/share/dash/alpamayo-venv/bin/python examples/alpamayo/verify.py
```

The checks change the illuminated traffic light between red and green while keeping the question and scene geometry fixed. Passing them verifies the vision path. It does not establish a winner on road-scene understanding or measure vehicle-motion performance.


In a separate attribution check, one green signal appeared among 23 red signals. The captured native input put it in DASH Frame 14, the rear-left camera at 1021 ms. The live model answered `0` when asked which frame contained it. The harness reports this as an incorrect model answer. Passing the color controls does not establish reliable frame attribution.
