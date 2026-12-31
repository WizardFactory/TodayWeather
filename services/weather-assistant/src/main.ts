import { listenWeatherAssistant } from './standalone.js';

// The bare command starts with both host surfaces disabled. Enabled installations
// supply verified access and explicitly gated sources to the standalone API.
const port = process.env.WEATHER_ASSISTANT_PORT;
try {
  const service = await listenWeatherAssistant({ port: port === undefined ? 0 : Number(port) });
  console.log('Weather assistant listening at ' + service.origin);
  const stop = () => { void service.close().catch(() => { process.exitCode = 1; }); };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
} catch {
  console.error('Weather assistant could not start');
  process.exitCode = 1;
}
