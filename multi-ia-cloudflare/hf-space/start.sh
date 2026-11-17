#!/bin/sh
# Flags conferidos no binário llamafile v0.10.1: --server, -m, --host, --port, --api-key, -c, -np, -t
if [ -z "$LLAMAFILE_API_KEY" ]; then
  echo "ERRO: defina o secret LLAMAFILE_API_KEY no Space (Settings > Variables and secrets). Sem chave a API ficaria aberta." >&2
  exit 1
fi
exec sh ./llamafile --server -m model.gguf --host 0.0.0.0 --port 7860 \
  --api-key "$LLAMAFILE_API_KEY" -c 8192 -np 1 -t 2
