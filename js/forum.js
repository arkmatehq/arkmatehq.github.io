// Community forum: posts, replies, likes and reports, for logged-in people only.
// The data and its rules live in Supabase (supabase/setup.sql): the database decides who may read,
// change or delete what; this page just shows the buttons that will work for you.
// Text people write is always shown as plain text (never as HTML).

const SECTIONS = {
  help: { name: 'Help', color: '#ffe14d' },
  taming: { name: 'Taming', color: '#5cdb5c' },
  breeding: { name: 'Breeding', color: '#ff5fa2' },
  website: { name: 'Website', color: '#ffffff' },
};
const POST_DAYS = 30;   // posts are removed this long after they're made (see setup.sql)
const GAME_TAGS = { ase: 'Evolved', asa: 'Ascended' };

const forum = {
  view: 'list',        // 'list', 'post', 'new', 'edit', 'reports', 'accounts'
  postId: null,
  section: 'all',
  search: '',
  me: null,            // my profile: { username, is_admin, banned, accepted_rules_at }
  reportCount: 0,
};

const db = () => account.client;

// Friendly versions of database errors.
function forumError(error, fallback) {
  const m = (error && error.message) || '';
  if (/Slow down/.test(m)) return m;
  if (/duplicate key|unique/i.test(m)) return "You've already done that.";
  if (/row-level security|permission denied/i.test(m)) return forum.me && forum.me.banned
    ? 'Your account has been banned from posting.' : "You're not allowed to do that.";
  if (/check constraint/i.test(m)) return 'That is too short or too long.';
  return fallback || "Something went wrong. Check your connection and try again.";
}

function timeAgo(iso) {
  const s = (Date.now() - new Date(iso)) / 1000;
  if (s < 60) return 'just now';
  if (s < 3600) return Math.floor(s / 60) + 'm ago';
  if (s < 86400) return Math.floor(s / 3600) + 'h ago';
  return Math.floor(s / 86400) + 'd ago';
}
function daysLeft(iso) {
  return Math.max(0, Math.ceil(POST_DAYS - (Date.now() - new Date(iso)) / 86400000));
}
const sectionTag = id => `<span class="forum-tag" style="--c:${SECTIONS[id].color}">${SECTIONS[id].name}</span>`;
const gameTag = g => (g ? `<span class="forum-tag plain">${GAME_TAGS[g]}</span>` : '');
const authorName = a => (a ? `<b>${esc(a.username)}</b>${a.is_admin ? ' <span class="forum-tag admin">Admin</span>' : ''}${a.banned || a.forum_banned ? ' <span class="forum-tag banned">Banned</span>' : ''}` : '<b>[deleted]</b>');
const countOf = x => (x && x[0] ? x[0].count : 0);

// Called by app.js whenever the Community page is shown.
async function setupForum() {
  if (!account.user) return;
  if (!forum.me || forum.me.id !== account.user.id) {
    const { data } = await db().from('profiles').select('id, username, is_admin, banned, accepted_rules_at').eq('id', account.user.id).single();
    forum.me = data || { id: account.user.id, username: account.username, is_admin: false, banned: false };
  }
  showForum(forum.view, forum.postId);
}

function showForum(view, postId = null) {
  forum.view = view;
  forum.postId = postId;
  const box = $('forum');
  box.innerHTML = '<p class="hint">Loading…</p>';
  ({ list: renderForumList, post: renderForumPost, new: renderPostForm, edit: renderPostForm, reports: renderReports,
     accounts: renderAccounts })[view](box);
  window.scrollTo(0, 0);
}

// ---------- List of posts ----------

async function renderForumList(box) {
  let q = db().from('forum_posts').select(`id, section, game, title, created_at, edited_at, user_id,
      author:profiles!forum_posts_author_fk(username, is_admin, banned, forum_banned),
      replies:forum_replies!forum_replies_post_fk(count),
      likes:forum_likes!forum_likes_post_fk(count)`)
    .order('created_at', { ascending: false }).limit(100);
  if (forum.section !== 'all') q = q.eq('section', forum.section);
  const words = forum.search.replace(/[,()%*\\:."']/g, ' ').trim();
  if (words) q = q.or(`title.ilike.%${words}%,body.ilike.%${words}%`);
  const [{ data: posts, error }] = await Promise.all([q, loadReportCount()]);
  if (forum.view !== 'list' || !forum.me) return;   // moved on, or logged out while loading

  const chips = [['all', 'All', null], ...Object.entries(SECTIONS).map(([id, s]) => [id, s.name, s.color])]
    .map(([id, name, color]) => `<button class="small forum-chip ${forum.section === id ? 'active' : ''}" data-section="${id}"
      ${color ? `style="--c:${color}"` : ''}>${color ? '<span class="forum-dot"></span>' : ''}${name}</button>`).join('');
  const rows = (posts || []).map(p => `
    <a class="forum-row" href="#" data-post="${p.id}" style="--c:${SECTIONS[p.section].color}">
      <div class="forum-row-main">
        <div class="forum-row-title">${esc(p.title)}</div>
        <div class="hint">${sectionTag(p.section)} ${gameTag(p.game)} by ${authorName(p.author)} · ${timeAgo(p.created_at)}</div>
      </div>
      <div class="forum-row-stats hint"><span title="Replies">💬 ${countOf(p.replies)}</span><span title="Likes">♥ ${countOf(p.likes)}</span></div>
    </a>`).join('');

  box.innerHTML = `
    <div class="forum-head">
      <h2>Community</h2>
      <div class="forum-head-buttons">
        ${forum.me.is_admin ? '<button id="forum-accounts">Accounts</button>' : ''}
        ${forum.me.is_admin ? `<button id="forum-reports">Reports${forum.reportCount ? ` <span class="forum-badge">${forum.reportCount}</span>` : ''}</button>` : ''}
        ${forum.me.banned ? '' : '<button id="forum-new" class="primary">+ New post</button>'}
      </div>
    </div>
    ${forum.me.banned ? '<p class="warn">Your account has been banned from posting. You can still read.</p>' : ''}
    <p class="hint">Ask for help, share tips and talk about the site. Posts are removed after ${POST_DAYS} days, or when the person who
      asked marks their problem as fixed. Be kind: posts that break the rules can be reported and removed.</p>
    <div class="forum-filters">
      <div class="forum-chips">${chips}</div>
      <input id="forum-search" type="search" placeholder="Search posts…" value="${esc(forum.search)}">
    </div>
    ${error ? `<p class="warn">${esc(forumError(error, "Couldn't load posts. Try refreshing the page."))}</p>` : ''}
    <div class="forum-list">${rows || (error ? '' : `<p class="hint">No posts${forum.section !== 'all' || words ? ' match' : ' yet. Be the first!'}</p>`)}</div>`;

  box.querySelectorAll('[data-section]').forEach(b => b.addEventListener('click', () => { forum.section = b.dataset.section; showForum('list'); }));
  box.querySelectorAll('[data-post]').forEach(a => a.addEventListener('click', e => { e.preventDefault(); showForum('post', +a.dataset.post); }));
  if ($('forum-new')) $('forum-new').addEventListener('click', async () => { if (await ensureRulesAccepted()) showForum('new'); });
  if ($('forum-reports')) $('forum-reports').addEventListener('click', () => showForum('reports'));
  if ($('forum-accounts')) $('forum-accounts').addEventListener('click', () => showForum('accounts'));
  let timer;
  $('forum-search').addEventListener('input', e => {
    clearTimeout(timer);
    timer = setTimeout(() => { forum.search = e.target.value; renderForumList($('forum')).then(() => {
      const s = $('forum-search'); s.focus(); s.setSelectionRange(s.value.length, s.value.length);
    }); }, 400);
  });
}

async function loadReportCount() {
  if (!forum.me || !forum.me.is_admin) return;
  const { count } = await db().from('forum_reports').select('id', { count: 'exact', head: true });
  forum.reportCount = count || 0;
}

// ---------- One post and its replies ----------

async function renderForumPost(box) {
  const id = forum.postId;
  const [postRes, repliesRes] = await Promise.all([
    db().from('forum_posts').select(`id, section, game, title, body, created_at, edited_at, user_id,
        author:profiles!forum_posts_author_fk(username, is_admin, banned, forum_banned),
        likes:forum_likes!forum_likes_post_fk(count)`).eq('id', id).maybeSingle(),
    db().from('forum_replies').select(`id, body, created_at, edited_at, user_id,
        author:profiles!forum_replies_author_fk(username, is_admin, banned, forum_banned),
        likes:forum_likes!forum_likes_reply_fk(count)`).eq('post_id', id).order('created_at'),
  ]);
  if (forum.view !== 'post' || forum.postId !== id || !forum.me) return;
  const post = postRes.data, replies = repliesRes.data || [];
  if (!post) {
    box.innerHTML = `<button id="forum-back" class="small">← All posts</button>
      <p class="hint">This post has been removed (it was fixed, deleted, or more than ${POST_DAYS} days old).</p>`;
    $('forum-back').addEventListener('click', () => showForum('list'));
    return;
  }
  // Which of these have I liked?
  const ids = replies.map(r => r.id);
  const { data: mine } = await db().from('forum_likes').select('post_id, reply_id').eq('user_id', account.user.id)
    .or(`post_id.eq.${id}${ids.length ? `,reply_id.in.(${ids.join(',')})` : ''}`);
  const likedPost = (mine || []).some(l => l.post_id === id);
  const likedReplies = new Set((mine || []).map(l => l.reply_id).filter(Boolean));
  if (forum.view !== 'post' || forum.postId !== id || !forum.me || !account.user) return;
  const meId = account.user.id, admin = forum.me.is_admin, canPost = !forum.me.banned;

  const actions = (kind, item, liked) => {
    const own = item.user_id === meId;
    return `<div class="forum-actions">
      <button class="small like ${liked ? 'liked' : ''}" data-like="${kind}:${item.id}" ${canPost ? '' : 'disabled'}>♥ ${countOf(item.likes)}</button>
      ${own && canPost ? `<button class="small" data-edit="${kind}:${item.id}">Edit</button>` : ''}
      ${own && kind === 'post' ? '<button class="small primary" data-fixed>✓ Mark as fixed</button>' : ''}
      ${own ? `<button class="small" data-delete="${kind}:${item.id}">Delete</button>` : ''}
      ${!own && admin ? `<button class="small danger" data-delete="${kind}:${item.id}">Delete (admin)</button>` : ''}
      ${!own && admin && item.author && !item.author.is_admin ? `<button class="small danger" data-ban="${item.user_id}" data-name="${esc(item.author.username)}" data-banned="${item.author.banned || item.author.forum_banned}">${item.author.banned || item.author.forum_banned ? 'Unban' : 'Ban'} ${esc(item.author.username)}</button>` : ''}
      ${!own && canPost ? `<button class="small" data-report="${kind}:${item.id}">Report</button>` : ''}
    </div>`;
  };
  const edited = x => (x.edited_at ? ' · edited' : '');

  box.innerHTML = `
    <button id="forum-back" class="small">← All posts</button>
    <article class="card forum-post" style="--c:${SECTIONS[post.section].color}">
      <div class="hint">${sectionTag(post.section)} ${gameTag(post.game)} by ${authorName(post.author)} · ${timeAgo(post.created_at)}${edited(post)}
        · removed in ${daysLeft(post.created_at)} days</div>
      <h2>${esc(post.title)}</h2>
      <div class="forum-body" data-body="post:${post.id}">${esc(post.body)}</div>
      ${actions('post', post, likedPost)}
    </article>
    <h3 class="forum-replies-title">${replies.length} ${replies.length === 1 ? 'reply' : 'replies'}</h3>
    ${replies.map(r => `
      <div class="card forum-reply">
        <div class="hint">${authorName(r.author)} · ${timeAgo(r.created_at)}${edited(r)}</div>
        <div class="forum-body" data-body="reply:${r.id}">${esc(r.body)}</div>
        ${actions('reply', r, likedReplies.has(r.id))}
      </div>`).join('')}
    ${canPost ? `
      <form id="reply-form" class="card forum-form">
        <label>Your reply <textarea id="reply-body" rows="4" maxlength="3000" required></textarea></label>
        <p id="reply-error" class="warn" hidden></p>
        <button type="submit" class="primary">Post reply</button>
      </form>` : '<p class="warn">Your account has been banned from posting. You can still read.</p>'}`;

  const showError = (msg, where = 'reply-error') => {
    const el = $(where) || box.querySelector('.forum-post');
    if ($(where)) { el.textContent = msg; el.hidden = false; } else alert(msg);
  };
  const reload = () => renderForumPost(box);
  $('forum-back').addEventListener('click', () => showForum('list'));

  box.querySelectorAll('[data-like]').forEach(b => b.addEventListener('click', async () => {
    const [kind, itemId] = b.dataset.like.split(':');
    const col = kind === 'post' ? 'post_id' : 'reply_id';
    b.disabled = true;
    const { error } = b.classList.contains('liked')
      ? await db().from('forum_likes').delete().eq('user_id', meId).eq(col, +itemId)
      : await db().from('forum_likes').insert({ [col]: +itemId });
    if (error) alert(forumError(error));
    reload();
  }));

  box.querySelectorAll('[data-edit]').forEach(b => b.addEventListener('click', () => {
    const [kind, itemId] = b.dataset.edit.split(':');
    if (kind === 'post') return showForum('edit', +itemId);
    const bodyEl = box.querySelector(`[data-body="reply:${itemId}"]`);
    const old = replies.find(r => r.id === +itemId).body;
    bodyEl.outerHTML = `<form class="forum-form" data-editform="${itemId}">
      <textarea rows="4" maxlength="3000" required>${esc(old)}</textarea>
      <button type="submit" class="small primary">Save</button> <button type="button" class="small" data-cancel>Cancel</button></form>`;
    const form = box.querySelector(`[data-editform="${itemId}"]`);
    form.querySelector('[data-cancel]').addEventListener('click', reload);
    form.addEventListener('submit', async e => {
      e.preventDefault();
      const { data, error } = await db().from('forum_replies').update({ body: form.querySelector('textarea').value.trim() })
        .eq('id', +itemId).select('id');
      if (error || !data.length) alert(forumError(error, "Couldn't save your changes."));
      reload();
    });
  }));

  box.querySelectorAll('[data-delete]').forEach(b => b.addEventListener('click', async () => {
    const [kind, itemId] = b.dataset.delete.split(':');
    const what = kind === 'post' ? 'this post and all its replies' : 'this reply';
    if (!confirm(`Delete ${what}? This can't be undone.`)) return;
    const { data, error } = await db().from(kind === 'post' ? 'forum_posts' : 'forum_replies').delete().eq('id', +itemId).select('id');
    if (error || !data.length) return alert(forumError(error, "Couldn't delete it."));
    kind === 'post' ? showForum('list') : reload();
  }));

  const fixed = box.querySelector('[data-fixed]');
  if (fixed) fixed.addEventListener('click', async () => {
    if (!confirm('Glad it\'s sorted! Marking it as fixed removes the post and its replies. Go ahead?')) return;
    const { data, error } = await db().from('forum_posts').delete().eq('id', id).select('id');
    if (error || !data.length) return alert(forumError(error, "Couldn't remove it."));
    showForum('list');
  });

  box.querySelectorAll('[data-report]').forEach(b => b.addEventListener('click', async () => {
    const [kind, itemId] = b.dataset.report.split(':');
    const reason = prompt('What is wrong with it? (optional; the admin will see this)');
    if (reason === null) return;
    const { error } = await db().from('forum_reports').insert({ [kind === 'post' ? 'post_id' : 'reply_id']: +itemId, reason: reason.slice(0, 500) });
    alert(error ? forumError(error) : 'Thanks, the admin will take a look.');
  }));

  box.querySelectorAll('[data-ban]').forEach(b => b.addEventListener('click', async () => {
    if (await setBanned(b.dataset.ban, b.dataset.name, b.dataset.banned !== 'true')) reload();
  }));

  if ($('reply-form')) $('reply-form').addEventListener('submit', async e => {
    e.preventDefault();
    if (!(await ensureRulesAccepted())) return;
    const btn = e.target.querySelector('[type=submit]');
    btn.disabled = true;
    const { error } = await db().from('forum_replies').insert({ post_id: id, body: $('reply-body').value.trim() });
    if (error) { btn.disabled = false; return showError(forumError(error)); }
    reload();
  });
}

// ---------- Write or edit a post ----------

async function renderPostForm(box) {
  const editing = forum.view === 'edit';
  let post = { section: 'help', game: state.game, title: '', body: '' };
  if (editing) {
    const { data } = await db().from('forum_posts').select('id, section, game, title, body').eq('id', forum.postId).maybeSingle();
    if (!data) return showForum('list');
    post = data;
  }
  box.innerHTML = `
    <button id="forum-back" class="small">← ${editing ? 'Back to the post' : 'All posts'}</button>
    <form id="post-form" class="card forum-form">
      <h2>${editing ? 'Edit your post' : 'New post'}</h2>
      <div class="forum-form-row">
        <label>Section
          <select id="post-section">${Object.entries(SECTIONS).map(([sid, s]) =>
            `<option value="${sid}" ${post.section === sid ? 'selected' : ''}>${s.name}</option>`).join('')}</select></label>
        <label>Game
          <select id="post-game">
            <option value="" ${!post.game ? 'selected' : ''}>Both / not game-specific</option>
            ${Object.entries(GAME_TAGS).map(([g, n]) => `<option value="${g}" ${post.game === g ? 'selected' : ''}>${n}</option>`).join('')}
          </select></label>
      </div>
      <label>Title <input id="post-title" maxlength="120" minlength="3" required value="${esc(post.title)}"
        placeholder="e.g. Rex keeps waking up before I finish feeding it"></label>
      <label>Message <textarea id="post-body" rows="8" maxlength="5000" required>${esc(post.body)}</textarea></label>
      <p class="hint">Only logged-in ArkMate users can see posts. Your username is shown on everything you write.
        Posts are removed after ${POST_DAYS} days.</p>
      <p id="post-error" class="warn" hidden></p>
      <button type="submit" class="primary">${editing ? 'Save changes' : 'Post'}</button>
    </form>`;
  $('forum-back').addEventListener('click', () => (editing ? showForum('post', forum.postId) : showForum('list')));
  $('post-form').addEventListener('submit', async e => {
    e.preventDefault();
    const btn = e.target.querySelector('[type=submit]');
    btn.disabled = true;
    const fields = { section: $('post-section').value, game: $('post-game').value || null,
      title: $('post-title').value.trim(), body: $('post-body').value.trim() };
    const res = editing
      ? await db().from('forum_posts').update(fields).eq('id', forum.postId).select('id').single()
      : await db().from('forum_posts').insert(fields).select('id').single();
    if (res.error || !res.data) {
      btn.disabled = false;
      $('post-error').textContent = forumError(res.error, "Couldn't save your post.");
      $('post-error').hidden = false;
      return;
    }
    showForum('post', res.data.id);
  });
}

// ---------- The posting rules, shown before someone's first post or reply ----------

// Resolves true once the person has agreed (straight away if they already have), false if they cancel.
function ensureRulesAccepted() {
  if (forum.me.accepted_rules_at) return Promise.resolve(true);
  return new Promise(resolve => {
    const dlg = document.createElement('dialog');
    dlg.className = 'dialog';
    dlg.innerHTML = `
      <h2>Before you post</h2>
      <p class="warn" style="margin-top:0">If you say or do anything harmful or discriminatory in a post or reply,
        your post may be taken down and your account may be banned from ArkMate.</p>
      <p class="hint">Be kind, help each other out, and use the Report button if you see something that breaks these rules.</p>
      <label class="filter"><input type="checkbox" id="rules-ok"> I understand</label>
      <p id="rules-error" class="warn" hidden></p>
      <div class="dialog-buttons">
        <button type="button" id="rules-continue" class="primary" disabled>Continue</button>
        <button type="button" id="rules-cancel">Cancel</button>
      </div>`;
    document.body.appendChild(dlg);
    const done = ok => { dlg.close(); dlg.remove(); resolve(ok); };
    dlg.querySelector('#rules-ok').addEventListener('change', e => { dlg.querySelector('#rules-continue').disabled = !e.target.checked; });
    dlg.querySelector('#rules-cancel').addEventListener('click', () => done(false));
    dlg.addEventListener('cancel', e => { e.preventDefault(); done(false); });   // Esc key
    dlg.querySelector('#rules-continue').addEventListener('click', async () => {
      const { error } = await db().rpc('arkmate_accept_rules');
      if (error) {
        const box = dlg.querySelector('#rules-error');
        box.textContent = forumError(error); box.hidden = false;
        return;
      }
      forum.me.accepted_rules_at = new Date().toISOString();
      done(true);
    });
    dlg.showModal();
  });
}

// ---------- Banning (admins only) ----------
// Two kinds of ban:
//   Community only  - the Community tab disappears and the database refuses them the forum.
//   Whole website   - logged out, can't log back in; the database refuses them pins, servers and the forum.

// Ban (asks which kind, and an optional reason) or unban an account. Resolves true if something changed.
function setBanned(userId, username, ban) {
  if (!ban) {
    if (!confirm(`Unban ${username}? They'll get back everything they were banned from.`)) return Promise.resolve(false);
    return saveBan(userId, { banned: false, forum_banned: false, ban_reason: null });
  }
  return new Promise(resolve => {
    const dlg = document.createElement('dialog');
    dlg.className = 'dialog';
    dlg.innerHTML = `
      <h2>Ban ${esc(username)}</h2>
      <label class="filter ban-choice"><input type="radio" name="ban-kind" value="forum" checked>
        <span><b>From Community only</b><br><span class="hint">The Community tab disappears for them. They can still log in and use their pins and servers.</span></span></label>
      <label class="filter ban-choice"><input type="radio" name="ban-kind" value="site">
        <span><b>From the whole website</b><br><span class="hint">They're logged out and can't log back in. Their pins, servers and Community access stop working.</span></span></label>
      <label>Reason <span class="hint">(optional, they'll see it)</span>
        <input id="ban-reason" maxlength="300" placeholder="e.g. Rude replies after a warning"></label>
      <p id="ban-error" class="warn" hidden></p>
      <div class="dialog-buttons">
        <button type="button" id="ban-go" class="primary">Ban</button>
        <button type="button" id="ban-cancel">Cancel</button>
      </div>`;
    document.body.appendChild(dlg);
    const done = ok => { dlg.close(); dlg.remove(); resolve(ok); };
    dlg.querySelector('#ban-cancel').addEventListener('click', () => done(false));
    dlg.addEventListener('cancel', e => { e.preventDefault(); done(false); });   // Esc key
    dlg.querySelector('#ban-go').addEventListener('click', async () => {
      const site = dlg.querySelector('input[name=ban-kind]:checked').value === 'site';
      const reason = dlg.querySelector('#ban-reason').value.trim().slice(0, 300) || null;
      const ok = await saveBan(userId, { banned: site, forum_banned: !site, ban_reason: reason }, dlg.querySelector('#ban-error'));
      if (ok) done(true);
    });
    dlg.showModal();
  });
}

async function saveBan(userId, fields, errorBox) {
  const { data, error } = await db().from('profiles').update(fields).eq('id', userId).select('id');
  if (error || !data.length) {
    const msg = forumError(error, "Couldn't change it (admins can't be banned).");
    if (errorBox) { errorBox.textContent = msg; errorBox.hidden = false; } else alert(msg);
    return false;
  }
  return true;
}

async function renderAccounts(box) {
  let q = db().from('profiles').select('id, username, is_admin, banned, forum_banned, ban_reason, created_at')
    .order('created_at', { ascending: false }).limit(200);
  const words = (forum.accountSearch || '').replace(/[,()%*\\:."']/g, ' ').trim();
  if (words) q = q.ilike('username', `%${words}%`);
  const { data, error } = await q;
  if (forum.view !== 'accounts' || !forum.me) return;
  const rows = (data || []).map(p => `
    <tr>
      <td>${esc(p.username)} ${p.is_admin ? '<span class="forum-tag admin">Admin</span>' : ''}
        ${p.banned || p.forum_banned ? `<span class="forum-tag banned">${p.banned ? 'Banned from website' : 'Banned from Community'}</span>${p.ban_reason ? ` <span class="hint">${esc(p.ban_reason)}</span>` : ''}` : ''}</td>
      <td class="hint">${new Date(p.created_at).toLocaleDateString()}</td>
      <td>${p.is_admin ? '' : `<button class="small ${p.banned || p.forum_banned ? '' : 'danger'}" data-acct="${p.id}" data-name="${esc(p.username)}"
        data-banned="${p.banned || p.forum_banned}">${p.banned || p.forum_banned ? 'Unban' : 'Ban…'}</button>`}</td>
    </tr>`).join('');
  box.innerHTML = `
    <button id="forum-back" class="small">← All posts</button>
    <h2>Accounts</h2>
    <p class="hint">Only admins see this. You can ban an account from the Community tab only, or from the whole website
      (logged out, can't log back in, pins and servers stop working). Unbanning gives everything back.</p>
    <input id="acct-search" type="search" placeholder="Search usernames…" value="${esc(forum.accountSearch || '')}" class="acct-search">
    ${error ? `<p class="warn">${esc(forumError(error))}</p>` : ''}
    <table class="acct-table"><thead><tr><th>Username</th><th>Joined</th><th></th></tr></thead><tbody>
      ${rows || '<tr><td colspan="3" class="hint">No accounts match.</td></tr>'}</tbody></table>`;
  $('forum-back').addEventListener('click', () => showForum('list'));
  box.querySelectorAll('[data-acct]').forEach(b => b.addEventListener('click', async () => {
    if (await setBanned(b.dataset.acct, b.dataset.name, b.dataset.banned !== 'true')) renderAccounts(box);
  }));
  let timer;
  $('acct-search').addEventListener('input', e => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      forum.accountSearch = e.target.value;
      renderAccounts(box).then(() => { const el = $('acct-search'); el.focus(); el.setSelectionRange(el.value.length, el.value.length); });
    }, 400);
  });
}

// ---------- Reports (admins only) ----------

async function renderReports(box) {
  const { data, error } = await db().from('forum_reports').select(`id, reason, created_at, post_id, reply_id,
      reporter:profiles!forum_reports_reporter_fk(username),
      post:forum_posts!forum_reports_post_fk(id, title, body, author:profiles!forum_posts_author_fk(username)),
      reply:forum_replies!forum_reports_reply_fk(id, body, post_id, author:profiles!forum_replies_author_fk(username))`)
    .order('created_at', { ascending: false });
  if (forum.view !== 'reports' || !forum.me) return;
  const items = (data || []).map(r => {
    const target = r.post || r.reply;
    const text = r.post ? `<b>${esc(r.post.title)}</b><br>${esc(r.post.body)}` : r.reply ? esc(r.reply.body) : '(already removed)';
    return `<div class="card">
      <div class="hint">${r.post ? 'Post' : 'Reply'} by <b>${esc(target && target.author ? target.author.username : '?')}</b>,
        reported by <b>${esc(r.reporter ? r.reporter.username : '?')}</b> · ${timeAgo(r.created_at)}</div>
      ${r.reason ? `<p><b>Reason:</b> ${esc(r.reason)}</p>` : ''}
      <div class="forum-body forum-quote">${text}</div>
      <div class="forum-actions">
        ${target ? `<button class="small" data-open="${r.post ? r.post.id : r.reply.post_id}">Open</button>
          <button class="small danger" data-remove="${r.post ? 'forum_posts' : 'forum_replies'}:${target.id}">Delete it</button>` : ''}
        <button class="small" data-dismiss="${r.id}">Dismiss report</button>
      </div>
    </div>`;
  }).join('');
  box.innerHTML = `
    <button id="forum-back" class="small">← All posts</button>
    <h2>Reports</h2>
    <p class="hint">Only admins see this. Deleting a post or reply also clears its reports.</p>
    ${error ? `<p class="warn">${esc(forumError(error))}</p>` : ''}
    ${items || '<p class="hint">No reports. All quiet!</p>'}`;
  $('forum-back').addEventListener('click', () => showForum('list'));
  box.querySelectorAll('[data-open]').forEach(b => b.addEventListener('click', () => showForum('post', +b.dataset.open)));
  box.querySelectorAll('[data-remove]').forEach(b => b.addEventListener('click', async () => {
    if (!confirm('Delete it for everyone?')) return;
    const [table, itemId] = b.dataset.remove.split(':');
    const { error: err } = await db().from(table).delete().eq('id', +itemId);
    if (err) alert(forumError(err));
    renderReports(box);
  }));
  box.querySelectorAll('[data-dismiss]').forEach(b => b.addEventListener('click', async () => {
    await db().from('forum_reports').delete().eq('id', +b.dataset.dismiss);
    renderReports(box);
  }));
}

// Logging out (or in as someone else) forgets the forum's state.
account.onChange(() => { forum.me = null; forum.view = 'list'; forum.postId = null; });

// app.js already drew the page before this file loaded; draw the forum now if it's showing.
if (state.game && state.page === 'community') render();
