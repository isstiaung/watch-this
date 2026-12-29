// Requests to our own server. It only answers with the key from the address this page was opened with.

const given = new URLSearchParams(location.hash.slice(1)).get("key");
if (given) history.replaceState(null, "", location.pathname + location.search);
// Kept for our other pages. Cookies would go to every port on localhost; this stays with ours.
try { if (given) localStorage.setItem("key", given); } catch { /* storage is off */ }
const key = () => { try { return localStorage.getItem("key") ?? ""; } catch { return given ?? ""; } };
// Opening a new address in this tab only changes the part after the #.
addEventListener("hashchange", () => location.reload());

export const get = (path) => fetch(path, { headers: { "X-Key": key() } });
export const post = (path, body = {}, options = {}) => fetch(path, {
  method: "POST", headers: { "Content-Type": "application/json", "X-Key": key() }, body: JSON.stringify(body), ...options,
});

/** What a page can't start without. If we aren't let in, say why and go no further. */
export async function need(path) {
  const answer = await get(path);
  if (answer.ok) return answer.json();
  document.body.textContent = (await answer.json()).error;
  return new Promise(() => {});
}
