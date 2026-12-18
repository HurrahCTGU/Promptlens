/**
 * 本地假接口：模拟一个 OpenAI 兼容的视觉模型，用于离线开发与联调。
 *
 *   node scripts/mock-server.mjs          # 监听 http://localhost:8787/v1
 *
 * 在应用「设置」里把接口地址填成 http://localhost:8787/v1，
 * 模型填 mock-vision，API Key 任意（或留空），即可跑通完整流程。
 */
import http from 'node:http';

const PORT = Number(process.env.PORT ?? 8787);

const INVENTORY = {
  summary: '黄昏时分的城市天台人像，暖色逆光，浅景深，胶片质感',
  subject: {
    main: '一位年轻女性，半身像，位于画面右中，约占画幅三分之一，身体略侧向左方，视线望向画面左侧远处',
    details: [
      '齐肩深棕色短发，发梢微卷，右侧别在耳后',
      '米白色粗针织开衫，麻花纹理，袖口卷至小臂',
      '内搭浅灰色圆领 T 恤',
      '左耳佩戴一枚细小的金色圆环耳环',
      '双手自然垂放，右手轻握手机，手机背面为墨绿色',
      '面部有自然淡妆，眉毛较浓，唇色偏豆沙色',
    ],
    materials: ['粗针织毛线', '棉质 T 恤', '金属耳环', '磨砂手机壳'],
    text_in_image: '',
  },
  environment: {
    scene: '城市高楼天台',
    background: '远处为密集的高层建筑群与一条河流，建筑呈剪影状，细节被虚化',
    foreground: '画面左下角有一段虚化的金属栏杆',
    props: ['金属栏杆', '空调外机'],
    time_weather: '黄昏（日落前后约 20 分钟），晴，少云',
  },
  composition: {
    shot_size: '中近景（腰部以上）',
    angle: '平视，机位略低于视线高度',
    placement: '主体位于九宫格右中格，面部落在右上交点附近；左侧大面积留白给天空与城市',
    depth: '前景栏杆虚化、中景人物清晰、背景城市完全虚化，纵深层次分明',
    lines: '栏杆形成一条自左下向中部的引导线；人物与背景明暗对比形成主体分离',
  },
  lighting: {
    type: '自然光',
    direction: '逆光偏侧，光源来自画面左后方（太阳方向）',
    quality: '柔光，阴影边缘柔和，明暗对比中等',
    highlights_shadows: '发丝与肩部有明显的金色轮廓光；面部处于阴影中，由天空散射光补亮；右侧脸颊有一道柔和的阴影过渡',
    color_temperature: '整体偏暖（约 4000K），暗部略带青蓝',
  },
  color: {
    palette: [
      { name: '暖橙', hex: '#E8935A', role: '主色' },
      { name: '暮蓝', hex: '#3B4E6B', role: '辅色' },
      { name: '米白', hex: '#EDE6DA', role: '点缀' },
      { name: '深褐', hex: '#2A1F1A', role: '背景' },
    ],
    saturation: '中等偏低',
    contrast: '中等偏高',
    grading: '胶片感调色，暗部偏青、亮部偏橙，略微降低绿色',
  },
  camera: {
    lens: '约 85mm 人像焦段，判断依据：背景压缩感明显、无广角畸变',
    focus: '焦点在人物眼睛，景深浅，背景光斑呈圆形',
    exposure_motion: '正常曝光，无运动模糊',
    texture: '有轻微胶片颗粒，暗部噪点可见，锐度适中',
  },
  style: {
    medium: '照片',
    genre: '环境人像 / 城市情绪片',
    references: '类似 Kodak Portra 400 的色彩风格',
    post_processing: '轻微暗角、胶片颗粒、暖色调色',
  },
  mood: '安静、略带叙事感与孤独感',
  uncertainties: ['无法确认具体城市与建筑名称', '无法确认相机型号与精确焦段', '无法确认拍摄日期'],
};

const PROMPT = {
  prompt:
    'a young woman standing on a city rooftop at dusk, waist-up medium close-up, positioned right of center with her face near the upper-right third, body turned slightly to the left, gaze looking off to the far left, shoulder-length dark brown hair with slightly wavy ends tucked behind her right ear, cream chunky cable-knit cardigan with sleeves pushed up to the forearms, light grey crew-neck t-shirt underneath, a thin gold hoop earring on the left ear, holding a dark green phone in her right hand, dense high-rise skyline and a river in the background reduced to soft silhouettes, blurred metal railing in the lower-left foreground, backlit from the left rear by the setting sun, golden rim light on hair and shoulders, face in soft shadow filled by sky light, warm orange sky (#E8935A) against dusk blue (#3B4E6B), muted saturation with a filmic teal-and-orange grade, shot on 85mm lens, shallow depth of field, round bokeh, subtle film grain, gentle vignette, quiet and slightly melancholic mood',
  negative_prompt:
    'cartoon, illustration, painting, 3d render, lowres, blurry face, extra fingers, deformed hands, oversaturated, harsh flash, text, watermark, logo',
  tags: [
    '环境人像',
    '城市天台',
    '黄昏逆光',
    '轮廓光',
    '85mm',
    '浅景深',
    '胶片颗粒',
    '暖橙与暮蓝',
    '情绪片',
  ],
  parameters: {
    aspect_ratio: '3:4',
    style_params: '--ar 3:4 --v 6.1 --s 250 --style raw',
    notes: '想要更强的胶片感可把 --s 降到 150，并配合 --cref 保持人物一致',
  },
  reproduction_tips: [
    '把原图作为风格参考图（--sref），可以显著贴近调色与颗粒质感',
    '手部与手机细节容易出错，必要时用局部重绘修正',
  ],
  fidelity_notes: [
    '面部处于阴影中，生成时容易变得过暗或过平，需要保留"backlit, face in soft shadow"这类描述',
    '背景建筑群的具体形状无法由文字复现，只能得到相似的城市剪影氛围',
  ],
};

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
  });
  res.end(body);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function streamText(res, text) {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive',
  });
  const size = 14;
  for (let i = 0; i < text.length; i += size) {
    const piece = text.slice(i, i + size);
    res.write(
      `data: ${JSON.stringify({ choices: [{ delta: { content: piece } }] })}\n\n`,
    );
    await sleep(12);
  }
  res.write('data: [DONE]\n\n');
  res.end();
}

function readBody(req) {
  return new Promise((resolve) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
    });
    req.on('end', () => resolve(raw));
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', `http://localhost:${PORT}`);

  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': '*',
      'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
    });
    res.end();
    return;
  }

  if (req.method === 'GET' && url.pathname.endsWith('/models')) {
    sendJson(res, 200, {
      data: [{ id: 'mock-vision' }, { id: 'mock-vision-fast' }],
    });
    return;
  }

  if (req.method === 'POST' && url.pathname.endsWith('/chat/completions')) {
    const raw = await readBody(req);
    let body = {};
    try {
      body = JSON.parse(raw || '{}');
    } catch {
      sendJson(res, 400, { error: { message: '请求体不是合法 JSON' } });
      return;
    }

    const text = (body.messages ?? [])
      .filter((message) => message.role === 'user')
      .map((message) =>
        typeof message.content === 'string'
          ? message.content
          : (message.content ?? []).map((part) => part.text ?? '').join('\n'),
      )
      .join('\n');

    let payload;
    if (text.includes('清点结果')) payload = PROMPT;
    else if (text.includes('逐项清点')) payload = INVENTORY;
    else payload = { inventory: INVENTORY, prompt: PROMPT };

    const content = JSON.stringify(payload);
    if (body.stream) {
      await streamText(res, content);
    } else {
      sendJson(res, 200, {
        choices: [{ message: { role: 'assistant', content } }],
      });
    }
    return;
  }

  sendJson(res, 404, { error: { message: `未实现的接口：${url.pathname}` } });
});

server.listen(PORT, () => {
  console.log(`Mock 视觉接口已启动：http://localhost:${PORT}/v1`);
  console.log('模型：mock-vision　API Key：任意');
});
