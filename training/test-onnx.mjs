// 用 transformers.js 直接跑注入后的 ONNX，验证输出质量。
// 用法：node test-onnx.mjs <图片路径> [模型目录]
import { AutoProcessor, AutoTokenizer, SmolVLMForConditionalGeneration, RawImage, env } from '@huggingface/transformers';
import path from 'node:path';

const imagePath = process.argv[2] || '../.verify/sample.png';
const modelDir = process.argv[3] || 'models/app-model';
const modelId = modelDir.split('/').pop();

env.localModelPath = path.resolve(modelDir, '..') + path.sep;
env.allowRemoteModels = false;
env.allowLocalModels = true;


console.log('加载模型：', modelId);
const started = Date.now();

const processor = await AutoProcessor.from_pretrained(modelId);
const tokenizer = await AutoTokenizer.from_pretrained(modelId);
const model = await SmolVLMForConditionalGeneration.from_pretrained(modelId, {
  dtype: {
    embed_tokens: 'q8',
    vision_encoder: 'q4',
    decoder_model_merged: 'q4',
  },
  device: 'cpu',
});

console.log(`加载完成 ${((Date.now() - started) / 1000).toFixed(1)}s`);

const image = await RawImage.read(imagePath);

// 与训练时保持一致：不切分、固定 512×512
const ip = processor.image_processor;
ip.config.do_image_splitting = false;
ip.config.size = { height: 512, width: 512 };
if (ip.config.max_image_size) ip.config.max_image_size = { longest_edge: 512 };

const messages = [
  {
    role: 'user',
    content: [{ type: 'image' }, { type: 'text', text: 'Describe this image.' }],
  },
];

const text = processor.apply_chat_template(messages, { add_generation_prompt: true });
const inputs = await processor(text, [image]);

const genStart = Date.now();
const generated = await model.generate({
  ...inputs,
  max_new_tokens: 120,
  do_sample: false,
  no_repeat_ngram_size: 4,
  repetition_penalty: 1.1,
});

const promptLength = inputs.input_ids.dims[1];
const sequences = generated.tolist();
const decoded = tokenizer.batch_decode(
  sequences.map((seq) => seq.slice(promptLength)),
  { skip_special_tokens: true },
);

console.log(`\n推理耗时 ${((Date.now() - genStart) / 1000).toFixed(1)}s`);
console.log('输出：', decoded[0]);
