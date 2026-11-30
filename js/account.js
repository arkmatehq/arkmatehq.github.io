// Accounts: sign up and log in with a username and password, using Supabase (js/config.js).
//
// Supabase accounts need an email address, so each username becomes a made-up address on the
// reserved ".invalid" domain (no email is ever sent there). Supabase stores only a scrambled
// (hashed) version of each password. The browser keeps people logged in until they log out.

// Small helpers (app.js has its own; this file loads first).
const byId = id => document.getElementById(id);
const escHtml = text => String(text).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const ACCOUNT_EMAIL_DOMAIN = 'users.arkmate.invalid';
const USERNAME_RULE = /^[A-Za-z0-9_]{3,20}$/;
const MIN_PASSWORD = 6;

const account = {
  client: null,    // the Supabase connection, or null when accounts aren't set up
  user: null,      // the logged-in user, or null
  ready: false,    // true once we know whether someone is logged in (a saved login is checked on page load)
  forumBanned: false,   // banned from the Community tab only
  listeners: [],
  get enabled() { return !!this.client; },
  get username() { return (this.user && this.user.user_metadata && this.user.user_metadata.username) || ''; },
  // Runs fn(user) whenever someone logs in or out.
  onChange(fn) { this.listeners.push(fn); },
};

(function connect() {
  const c = window.ARKMATE_CONFIG || {};
  if (!c.supabaseUrl || !c.supabaseKey || !window.supabase) return;
  account.client = window.supabase.createClient(c.supabaseUrl, c.supabaseKey, {
    auth: { persistSession: true, autoRefreshToken: true, storageKey: 'arkmate.auth' },
  });
  account.client.auth.onAuthStateChange((event, session) => {
    const user = session ? session.user : null;
    const changed = (user && user.id) !== (account.user && account.user.id);
    const firstCheck = event === 'INITIAL_SESSION' && !account.ready;   // finished checking for a saved login
    account.user = user;
    if (firstCheck) account.ready = true;
    // Run the rest after Supabase finishes (calling it again from inside this callback can stall).
    // A banned account is logged straight back out; logIn() waits for this check to finish.
    if (changed || firstCheck) account.pendingCheck = new Promise(resolve => setTimeout(async () => {
      if (!user) account.forumBanned = false;
      const ban = user ? await banInfo(user.id) : null;
      if (ban) {
        await account.client.auth.signOut();   // the "logged out" event then updates the page
        if (!account.loggingIn && account.banShownFor !== user.id) { account.banShownFor = user.id; alert(banMessage(ban)); }   // once
        return resolve(ban);
      }
      updateAccountButton();
      account.listeners.forEach(fn => fn(user));
      resolve(null);
    }, 0));
  });
})();

const emailFor = username => username.toLowerCase() + '@' + ACCOUNT_EMAIL_DOMAIN;

// Has an admin banned this account from the whole website? Returns { ban_reason } if so, else null.
// Also notes a Community-only ban in account.forumBanned (app.js then hides the Community tab).
// (If the check itself fails, e.g. no internet, let them in: the database still refuses banned accounts.)
async function banInfo(userId) {
  const { data } = await account.client.from('profiles').select('banned, forum_banned, ban_reason').eq('id', userId).maybeSingle();
  account.forumBanned = !!(data && data.forum_banned);
  return data && data.banned ? data : null;
}
const banMessage = ban => 'This account has been banned from ArkMate.' + (ban.ban_reason ? ' Reason: ' + ban.ban_reason : '');

// Turns Supabase's error messages into plain ones.
function accountError(err) {
  const m = (err && err.message) || String(err);
  if (/already registered|already exists/i.test(m)) return 'That username is taken. Try another one.';
  if (/invalid login credentials/i.test(m)) return 'Wrong username or password.';
  if (/password/i.test(m) && /least|short|weak/i.test(m)) return `Password must be at least ${MIN_PASSWORD} characters.`;
  if (/rate limit|too many/i.test(m)) return 'Too many tries. Wait a minute and try again.';
  if (/fetch|network/i.test(m)) return "Couldn't reach the account server. Check your internet connection.";
  return m;
}

async function signUp(username, password) {
  if (!USERNAME_RULE.test(username)) throw new Error('Usernames are 3–20 letters, numbers or _ (no spaces).');
  if (password.length < MIN_PASSWORD) throw new Error(`Password must be at least ${MIN_PASSWORD} characters.`);
  const { data, error } = await account.client.auth.signUp({
    email: emailFor(username), password, options: { data: { username } },
  });
  if (error) throw new Error(accountError(error));
  // Supabase answers a taken name with an account that has no identities (so it doesn't reveal emails).
  if (data.user && data.user.identities && data.user.identities.length === 0) throw new Error(accountError('already registered'));
  if (!data.session) throw new Error('Account made, but Supabase wants an email confirmation. Turn off "Confirm email" in Supabase (see supabase/README.md).');
}

async function logIn(username, password) {
  account.loggingIn = true;
  try {
    const { error } = await account.client.auth.signInWithPassword({ email: emailFor(username.trim()), password });
    if (error) throw new Error(accountError(error));
    await new Promise(r => setTimeout(r, 20));   // let the ban check start
    const ban = await account.pendingCheck;
    if (ban) throw new Error(banMessage(ban));
  } finally {
    account.loggingIn = false;
  }
}

async function logOut() {
  await account.client.auth.signOut();
}

// ---------- The log-in window ----------

let accountMode = 'login';   // 'login' or 'signup'

function updateAccountButton() {
  const btn = byId('account-btn');
  btn.hidden = !account.enabled;
  btn.textContent = account.user ? '👤 ' + account.username : 'Log in';
  btn.classList.toggle('logged-in', !!account.user);
}

function openAccountDialog(mode = 'login') {
  accountMode = mode;
  renderAccountDialog();
  byId('account-dialog').showModal();
}

function renderAccountDialog() {
  const box = byId('account-body');
  if (account.user) {
    box.innerHTML = `
      <h2>Your account</h2>
      <p>Logged in as <b>${escHtml(account.username)}</b>.</p>
      <p class="hint">Your own map locations and saved servers are kept in this account, so they're on every device you log in on.</p>
      <div class="dialog-buttons">
        <button type="button" id="account-logout">Log out</button>
        <button type="button" data-close>Close</button>
      </div>`;
    byId('account-logout').addEventListener('click', async () => {
      await logOut();
      byId('account-dialog').close();
    });
  } else {
    const signup = accountMode === 'signup';
    box.innerHTML = `
      <div class="dialog-tabs">
        <button type="button" data-mode="login" class="${signup ? '' : 'active'}">Log in</button>
        <button type="button" data-mode="signup" class="${signup ? 'active' : ''}">Sign up</button>
      </div>
      <form id="account-form" autocomplete="on">
        <label>Username
          <input id="account-username" name="username" autocomplete="username" required maxlength="20"
            ${signup ? 'pattern="[A-Za-z0-9_]{3,20}" title="3–20 letters, numbers or _"' : ''}></label>
        <label>Password
          <input id="account-password" name="password" type="password" required minlength="${MIN_PASSWORD}"
            autocomplete="${signup ? 'new-password' : 'current-password'}"></label>
        ${signup ? `<label>Password again
          <input id="account-password2" type="password" required autocomplete="new-password"></label>
          <p class="hint">Usernames are 3–20 letters, numbers or _. There's no email, so there's no "forgot password":
            pick one you'll remember (your browser can save it for you).</p>` : ''}
        <p id="account-error" class="warn" hidden></p>
        <div class="dialog-buttons">
          <button type="submit" class="primary">${signup ? 'Create account' : 'Log in'}</button>
          <button type="button" data-close>Cancel</button>
        </div>
      </form>`;
    box.querySelectorAll('[data-mode]').forEach(b => b.addEventListener('click', () => {
      accountMode = b.dataset.mode; renderAccountDialog();
    }));
    byId('account-form').addEventListener('submit', async e => {
      e.preventDefault();
      const username = byId('account-username').value.trim(), password = byId('account-password').value;
      const errorBox = byId('account-error');
      const submit = e.target.querySelector('[type=submit]');
      errorBox.hidden = true;
      try {
        if (signup && password !== byId('account-password2').value) throw new Error("The two passwords don't match.");
        submit.disabled = true;
        submit.textContent = signup ? 'Creating…' : 'Logging in…';
        await (signup ? signUp(username, password) : logIn(username, password));
        byId('account-dialog').close();
      } catch (err) {
        errorBox.textContent = err.message;
        errorBox.hidden = false;
        submit.disabled = false;
        submit.textContent = signup ? 'Create account' : 'Log in';
      }
    });
    setTimeout(() => byId('account-username').focus(), 0);
  }
  box.querySelectorAll('[data-close]').forEach(b => b.addEventListener('click', () => byId('account-dialog').close()));
}

byId('account-btn').addEventListener('click', () => openAccountDialog('login'));
updateAccountButton();
