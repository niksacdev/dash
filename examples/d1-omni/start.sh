#!/bin/sh
# Start the Liquid D1 Omni decision service used by DASH on this Mac.
set -eu

if [ "$(uname -s)/$(uname -m)" != Darwin/arm64 ]; then
  echo "D1 panel inspection requires an Apple Silicon Mac." >&2
  exit 1
fi

runtime_python="${DASH_D1_PYTHON:-$HOME/.local/share/dash/d1-omni-venv/bin/python}"
checkpoint="$HOME/.lmstudio/models/LiquidAI/d1-Omni-2B-MLX-fp16"
if [ ! -x "$runtime_python" ]; then
  echo "Install the D1 Python environment described in the setup guide, or set DASH_D1_PYTHON to its interpreter." >&2
  exit 1
fi
if [ ! -s "$checkpoint/model.safetensors" ] || [ ! -s "$checkpoint/calibration.json" ]; then
  echo "Download LiquidAI/d1-Omni-2B-MLX-fp16 into the LM Studio models folder before starting this service." >&2
  exit 1
fi

export HF_HUB_OFFLINE=1 TRANSFORMERS_OFFLINE=1 HF_HUB_DISABLE_TELEMETRY=1
"$runtime_python" -I -c '
from importlib.metadata import version
from mlx_vlm.models.d1_lfm3_omni import Model
from mlx_vlm.server.decisions import DecisionRequest
if version("mlx-vlm") != "0.8.0" or "images" not in Model.decision_media or "images" not in DecisionRequest.model_fields:
    raise SystemExit("Install the verified MLX-VLM 0.8.0 native decision runtime.")
'
exec "$runtime_python" -I -m mlx_vlm server --host 127.0.0.1 --port 52994 --decision-model "$checkpoint"
