// Requests that change or run something. The server only accepts them from its own pages.

let token = document.querySelector('meta[name="token"]').content;

const send = (path, body, options) => fetch(path, {
  method: "POST", headers: { "Content-Type": "application/json", "X-Token": token }, body: JSON.stringify(body), ...options,
});

export async function post(path, body = {}, options = {}) {
  const answer = await send(path, body, options);
  if (answer.status !== 403) return answer;
  // The server was restarted since this page opened, so its token is new. Get it and try once more.
  const page = new DOMParser().parseFromString(await (await fetch("/setup")).text(), "text/html");
  token = page.querySelector('meta[name="token"]')?.content ?? token;
  return send(path, body, options);
}
