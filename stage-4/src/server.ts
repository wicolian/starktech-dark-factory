import { createHttpServer } from './http.ts';
import { Journal } from './journal.ts';
import { Service } from './service.ts';
import { warmUp } from './warmup.ts';

// The service listens only once its state is back, so the first answer is a ready one.
const service = new Service(Journal.open(process.env.DATA_DIR ?? 'data'));
warmUp();
createHttpServer(service).listen(Number(process.env.PORT ?? 8080), '0.0.0.0');

process.on('SIGTERM', () => process.exit(0));
