export function onRequest({ request, env }) {
  return env.SIGNAL.fetch(request);
}
