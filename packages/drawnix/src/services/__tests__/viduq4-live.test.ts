// @vitest-environment node
/** Explicit opt-in: one paid submission; subsequent runs resume the saved task. */
import { expect, it } from 'vitest';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { submitVideoGeneration, pollVideoUntilComplete } from '../media-api/video-api';
import { extractInlineVideoUrl } from '../video-binding-utils';

it.skipIf(!process.env.VIDU_LIVE_API_KEY)(
  'generates and downloads a real Vidu Q4 preview video',
  async () => {
    const outputDir = process.env.VIDU_LIVE_OUTPUT_DIR || '/tmp/opentu-viduq4-live';
    mkdirSync(outputDir, { recursive: true });
    const taskFile = `${outputDir}/task.json`;
    const markerFile = `${outputDir}/submission-started`;
    const config = {
      apiKey: process.env.VIDU_LIVE_API_KEY!,
      baseUrl: 'https://api.tu-zi.com/v1',
      defaultModel: 'viduq4-preview',
    };
    let taskId: string;
    if (existsSync(taskFile)) {
      taskId = JSON.parse(readFileSync(taskFile, 'utf8')).taskId;
    } else {
      if (existsSync(markerFile)) throw new Error('Submission outcome uncertain; inspect provider history before submitting again.');
      const imagePath = process.env.VIDU_LIVE_IMAGE_PATH;
      if (!imagePath) throw new Error('VIDU_LIVE_IMAGE_PATH must point to a PNG reference');
      const reference = `data:image/png;base64,${readFileSync(imagePath).toString('base64')}`;
      writeFileSync(markerFile, new Date().toISOString(), { flag: 'wx' });
      taskId = await submitVideoGeneration({
        model: config.defaultModel,
        prompt: 'Slow cinematic camera push toward the blue ceramic teapot. Preserve its shape and cream background. Subtle natural light, no text.',
        duration: 3,
        size: '540p',
        referenceImages: [reference],
        params: { vidu_action: 'generate' },
      }, config, AbortSignal.timeout(120000));
      writeFileSync(taskFile, JSON.stringify({ taskId, model: config.defaultModel, duration: 3, size: '540p' }, null, 2));
    }
    console.log('VIDU_LIVE_TASK', taskId);
    const result = await pollVideoUntilComplete(taskId, config, {
      interval: 10000,
      signal: AbortSignal.timeout(900000),
    });
    const url = extractInlineVideoUrl(result);
    expect(url).toBeTruthy();
    // The signed result URL is fetched without API credentials and never logged.
    const response = await fetch(url!, { signal: AbortSignal.timeout(120000) });
    expect(response.ok).toBe(true);
    const bytes = new Uint8Array(await response.arrayBuffer());
    expect(bytes.length).toBeGreaterThan(1000);
    writeFileSync(`${outputDir}/result.mp4`, bytes);
    const report = { taskId, model: config.defaultModel, status: result.status, duration: 3, size: '540p', bytes: bytes.length };
    writeFileSync(`${outputDir}/report.json`, JSON.stringify(report, null, 2));
    console.log('VIDU_LIVE_RESULT', JSON.stringify(report));
  },
  1200000
);
