# Space Docker do Hugging Face (CPU gratuita, sem cartão): llamafile + Qwen3-4B-Thinking (GGUF Q4_K_M, ~2,5 GB)
FROM debian:bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends curl ca-certificates && rm -rf /var/lib/apt/lists/*
RUN useradd -m -u 1000 user
USER user
WORKDIR /home/user/app

ARG LLAMAFILE_VERSION=0.10.1
# Mesmo modelo do vídeo. Para trocar: altere MODEL_URL (qualquer .gguf público do Hugging Face).
ARG MODEL_URL=https://huggingface.co/pramodlohra/Qwen3_4B_thinking_finetune/resolve/main/qwen3-4b-thinking-2507.Q4_K_M.gguf

RUN curl -fL --retry 3 -o llamafile https://github.com/mozilla-ai/llamafile/releases/download/${LLAMAFILE_VERSION}/llamafile-${LLAMAFILE_VERSION} && chmod +x llamafile
RUN curl -fL --retry 3 -o model.gguf "${MODEL_URL}"

COPY --chown=user start.sh .
EXPOSE 7860
CMD ["sh", "start.sh"]
