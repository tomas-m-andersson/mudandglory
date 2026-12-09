// Save and load the game as a JSON file in a GitHub repo (Contents API).

function b64encode(str) {
  const bytes = new TextEncoder().encode(str);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

function b64decode(b64) {
  const bin = atob(b64.replace(/\n/g, ''));
  return new TextDecoder().decode(Uint8Array.from(bin, c => c.charCodeAt(0)));
}

function call(gh, method, body) {
  const url = `https://api.github.com/repos/${gh.owner}/${gh.repo}/contents/${gh.path}`;
  return fetch(url, {
    method,
    cache: 'no-store',
    headers: {
      Authorization: `Bearer ${gh.token}`,
      Accept: 'application/vnd.github+json'
    },
    body: body ? JSON.stringify(body) : undefined
  });
}

function explain(status) {
  if (status === 401) return 'The token was rejected. Check that it is correct and not expired.';
  if (status === 403) return 'The token is not allowed to write to this repo. It needs Contents: Read and write.';
  if (status === 404) return 'Repo or file not found. Check owner and repo name.';
  return `GitHub answered with error ${status}.`;
}

// The save files in the folder of the save path.
export async function ghList(gh) {
  const dir = gh.path.includes('/') ? gh.path.slice(0, gh.path.lastIndexOf('/')) : '';
  const r = await call({ ...gh, path: dir });
  if (r.status === 404) return [];
  if (!r.ok) throw new Error(explain(r.status));
  const j = await r.json();
  return (Array.isArray(j) ? j : []).filter(f => f.type === 'file' && f.name.endsWith('.json')).map(f => ({ name: f.name, path: f.path, size: f.size }));
}

export async function ghLoad(gh) {
  const r = await call(gh, 'GET');
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(explain(r.status));
  const j = await r.json();
  return JSON.parse(b64decode(j.content));
}

export async function ghSave(gh, game) {
  let sha;
  const r = await call(gh, 'GET');
  if (r.ok) sha = (await r.json()).sha;
  else if (r.status !== 404) throw new Error(explain(r.status));
  const put = await call(gh, 'PUT', {
    message: `Save: ${game.club.name}, season ${game.season}, week ${game.week}`,
    content: b64encode(JSON.stringify(game, null, 2)),
    sha
  });
  if (!put.ok) throw new Error(explain(put.status));
}

// The file with its version id (sha), or null when there is no file yet.
export async function ghGet(gh) {
  const r = await call(gh, 'GET');
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(explain(r.status));
  const j = await r.json();
  return { data: JSON.parse(b64decode(j.content)), sha: j.sha };
}

// Writes the file. sha must be the version it replaces (none for a new file).
// Returns the new sha. Throws an error with .conflict = true when the file changed in between.
export async function ghPut(gh, game, sha) {
  const put = await call(gh, 'PUT', {
    message: `Save: ${game.club.name}, season ${game.season}, ${game.date || 'week ' + game.week}`,
    content: b64encode(JSON.stringify(game)),
    sha
  });
  if (put.status === 409 || put.status === 422) { const e = new Error('The file on GitHub changed.'); e.conflict = true; throw e; }
  if (!put.ok) throw new Error(explain(put.status));
  return (await put.json()).content.sha;
}

// Removes the file. A missing file counts as removed.
export async function ghDelete(gh, message = 'Delete save') {
  const r = await call(gh, 'GET');
  if (r.status === 404) return;
  if (!r.ok) throw new Error(explain(r.status));
  const { sha } = await r.json();
  const del = await call(gh, 'DELETE', { message, sha });
  if (!del.ok && del.status !== 404) throw new Error(explain(del.status));
}
