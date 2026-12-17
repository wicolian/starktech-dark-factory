import assert from 'node:assert/strict';
import { once } from 'node:events';
import { Agent, get } from 'node:http';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import { createHttpServer } from '../src/http.ts';
import type { Service } from '../src/service.ts';

test('clients that connect together all get a first answer before any of them gets many', async () => {
  const server = createHttpServer({} as Service).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address() as AddressInfo;
  const answers = new Array<number>(30).fill(0);
  let mostBeforeLastFirst = 0;
  const client = async (index: number) => {
    const agent = new Agent({ keepAlive: true, maxSockets: 1 });
    while (answers.includes(0)) {
      await new Promise<void>((resolve, reject) => {
        get({ port, host: '127.0.0.1', path: '/health', agent }, (response) => response.resume().on('end', resolve))
          .on('error', reject);
      });
      answers[index]! += 1;
      if (answers.includes(0)) mostBeforeLastFirst = Math.max(mostBeforeLastFirst, answers[index]!);
    }
    agent.destroy();
  };
  await Promise.all(answers.map((_, index) => client(index)));
  server.close();
  assert.ok(mostBeforeLastFirst < 10, `one client had ${mostBeforeLastFirst} answers while another had none`);
});
