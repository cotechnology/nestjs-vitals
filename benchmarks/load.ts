/**
 * Sends requests from a process of its own: `node load.js <url> <connections> <seconds>`. Every connection sends its
 * next request as soon as the previous one is answered.
 */
import { Agent, get } from 'node:http';
import { type Load, quantile } from './measured.js';

const [url = '', connections = '1', seconds = '1'] = process.argv.slice(2);
const agent = new Agent({ keepAlive: true, maxSockets: Number(connections) });
const durations: number[] = [];
const started = performance.now();
const until = started + Number(seconds) * 1_000;

async function send(): Promise<void> {
  while (performance.now() < until) {
    const sentAt = performance.now();
    await new Promise<void>((resolve, reject) => {
      get(url, { agent }, (response) => {
        if (response.statusCode !== 200) {
          reject(new Error(`${url} answered ${response.statusCode}`));
        }

        response.resume().once('end', resolve);
      }).once('error', reject);
    });
    durations.push(performance.now() - sentAt);
  }
}

await Promise.all(Array.from({ length: Number(connections) }, send));
const took = (performance.now() - started) / 1_000;
agent.destroy();
const sorted = Float64Array.from(durations).sort();
process.send?.({
  requests: sorted.length,
  seconds: took,
  p50: quantile(sorted, 0.5),
  p95: quantile(sorted, 0.95),
  p99: quantile(sorted, 0.99),
} satisfies Load);
process.disconnect?.();
