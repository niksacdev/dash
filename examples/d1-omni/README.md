# Liquid D1 Omni visual decisions on Apple Silicon

DASH sends automotive inspection cases to MLX-VLM’s native decision head at `127.0.0.1:52994`. Liquid D1 Omni supplies eight booleans and their measured probabilities per case. The other comparison lane uses the resident LFM3 Omni vision model in LM Studio. Both lanes receive the same public task and ordered JPEGs. The four-case sample is described in the [automotive inspection example](../../packages/service/examples/automotive-panel/README.md).

## Install once

Use an Apple Silicon Mac, Python 3.12, and `uv`. Download the complete FP16 checkpoint into `~/.lmstudio/models/LiquidAI/d1-Omni-2B-MLX-fp16`, including its calibration, processor, tokenizer and weights. [LiquidAI checkpoint](https://huggingface.co/LiquidAI/d1-Omni-2B-MLX-fp16)

The verified MLX-VLM build is version 0.8.0 from commit `43893667449fd5cdc621a8c8da3624ce014f202f`. The following commands install that software and its dependencies in a dedicated environment. The server reads the Liquid checkpoint from disk. [Pinned runtime source](https://github.com/SMJD11/mlx-vla/tree/43893667449fd5cdc621a8c8da3624ce014f202f/mlx_vlm/models/d1_lfm3_omni)

```sh
uv venv --python 3.12 "$HOME/.local/share/dash/d1-omni-venv"
uv pip install --python "$HOME/.local/share/dash/d1-omni-venv/bin/python" \
  'mlx-vlm @ git+https://github.com/SMJD11/mlx-vla.git@43893667449fd5cdc621a8c8da3624ce014f202f'
install -m 755 examples/d1-omni/start.sh "$HOME/.local/share/dash/start-d1-omni"
```

The final command runs from the repository root. If the verified runtime is already installed in a separate environment, set `DASH_D1_PYTHON` to its absolute Python executable and install just the launcher.

## Start and verify

```sh
"$HOME/.local/share/dash/start-d1-omni"
```

Keep that terminal open. The launcher binds only to loopback and disables model downloads. Reopening DASH leaves this owner-started process running. After restarting the Mac, run the same command again. Stop the service with Ctrl+C in its terminal.

Wait for **Decision model ready**, then refresh **Local runtimes** in DASH. The MLX health response must identify the selected unadapted checkpoint in its decision cache. The downloaded D1 entry in the LM Studio catalogue directs you here. Separately load **lfm3-omni-2b** in LM Studio for the comparison.

Each native `POST /v1/decisions` includes the absolute checkpoint directory only on the local wire. DASH checks that the returned identity matches that directory before saving the answer. Saved receipts use the public checkpoint name, the versioned panel operation, all eight questions and their observed probabilities. The service does not report a model commit, so the serving revision stays unreported. A failed, refused or incomplete set of decisions produces no confirmed inventory.
