`vocab.json` and `decoder.onnx` are derived from Cohere Transcribe 2.0 Nano by Cohere Labs (Apache-2.0), through Kaption's ONNX conversion
(huggingface.co/kaptionai/cohere-transcribe-2-nano-web, Apache-2.0). Changed here: the tokenizer is reduced to its list of pieces, and the
decoder's 4-bit MatMulNBits nodes became plain MatMul nodes whose weights `unpack()` fills in from the downloaded file.
Not endorsed by Cohere or Kaption.
