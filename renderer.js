(function () {
  'use strict';

  var Trystero = window.Trystero || {};
  var CONFIG = window.GC_CONFIG || {};

  if (typeof Trystero.joinRoom !== 'function') {
    document.body.innerHTML =
      '<div style="padding:40px;color:#fff;font-family:Segoe UI,sans-serif">' +
      '<h1>LLCord failed to start</h1><p>The chat library did not load. Re-download the app and try again.</p></div>';
    return;
  }

  var APP_ID = 'cypherus.private-gc-chat.v1';
  var ROOM_ID = CONFIG.roomId || 'KtX59mu7cbz_Ni1myePxcE7175ArrHGp';
  var ROOM_PASSWORD = CONFIG.password || 'KtX59mu7cbz_Ni1myePxcE7175ArrHGp';
  var LEGACY_ROOM_ID = 'cypherus-LLC';
  var ROOM_CONVERSATION = '__room__';
  var STORE_KEY = 'gcchat.v1.store';
  var LEGACY_PROFILE_KEY = 'gcchat.v1.profile';
  var RELATIONSHIP_PREFIX = 'gcchat.v1.relationships.';
  var EMOJIS = ['💬', '🐱', '🐶', '🦊', '🐼', '🌙', '⭐', '🔥', '🍕', '🎧', '🎮', '🪐', '🌸', '👾', '🧊', '☕'];
  var HISTORY_LIMIT = 400;
  var REQUEST_LIMIT = 20;
  var ADMIN_KEY = 'gcchat.v1.admin';
  var ADMIN_PIN = 'THESCARYARACHNIDISKEY';
  var SUPER_PASSWORD = 'SUPERSECRETKEYTHATNOONEWILLFIND';
  var ADMIN_ACCOUNT_NAME = 'Cypherus';
  var ROOM_BRAND_NAME = 'Looeys Little Circus';
  var DEFAULT_ADMIN = {
    pin: ADMIN_PIN,
    appName: 'LLCord',
    roomId: ROOM_ID,
    password: ROOM_PASSWORD,
    roomTitles: {},
    chatTitles: {},
    groupIcon: '🎪',
    groupDescription: 'Main group chat · everyone in the room',
    categories: [],
    channelSyncTs: 0,
    accent: '#23a55a',
    bg: '#1e1f22',
    sidebar: '#2b2d31',
    panel: '#313338',
    chunk: 524288,
    previews: true,
    logo: ''
  };

  function createVoiceState() {
    return {
      joined: false,
      joining: false,
      muted: false,
      deafened: false,
      noiseSuppression: true,
      localStream: null,
      remoteStreams: {},
      audioEls: {},
      speaking: {},
      peerState: {},
      audioCtx: null,
      analyser: null,
      analyserData: null,
      speakingTimer: null,
      error: ''
    };
  }

  var state = {
    room: null,
    self: null,
    profileState: null,
    chatAction: null,
    fileAction: null,
    voiceAction: null,
    pendingFiles: [],
    replyTo: null,
    incomingQueue: {},
    fileWriteChain: {},
    fileUrls: {},
    roomId: ROOM_ID,
    password: ROOM_PASSWORD,
    account: null,
    active: ROOM_CONVERSATION,
    selectedEmoji: '💬',
    pendingAvatar: '',
    history: {},
    unread: {},
    relationships: emptyRelationships(),
    mobileTab: 'chats',
    store: loadStore(),
    editingAccountId: null,
    passwordAccountId: null,
    passwordMode: 'login',
    devMode: false,
    superMode: false,
    admin: loadAdminSettings(),
    voice: createVoiceState()
  };

  var $ = function (id) { return document.getElementById(id); };

  var browserDownloadDir = null;
  var browserFiles = {};

  function safeDownloadName(name) {
    var cleaned = String(name || 'file').replace(/[<>:"\/\\|?*\u0000-\u001f]/g, '_').trim();
    return cleaned.slice(0, 180) || 'file';
  }

  async function chooseBrowserDownloadDir() {
    if (!window.showDirectoryPicker) {
      toast('This browser cannot pick a folder. Files will download normally.');
      return;
    }
    try {
      browserDownloadDir = await window.showDirectoryPicker({ id: 'looey-downloads', mode: 'readwrite' });
      state.admin.downloadFolder = browserDownloadDir.name;
      saveAdminSettings();
      $('admin-folder-name').textContent = 'Streaming incoming files to ' + browserDownloadDir.name;
      toast('Incoming files will stream to ' + browserDownloadDir.name);
    } catch (error) {
      if (error && error.name !== 'AbortError') {
        toast('Could not choose folder: ' + (error && error.message ? error.message : String(error)));
      }
    }
  }

  async function browserStartFile(transferId, fileName, size) {
    var safe = safeDownloadName(fileName);
    var filePath = 'browser:' + transferId;
    var entry = { path: filePath, name: safe, size: size, written: 0, chunks: [], writable: null, handle: null };
    browserFiles[transferId] = entry;

    if (browserDownloadDir) {
      try {
        entry.handle = await browserDownloadDir.getFileHandle(safe, { create: true });
        entry.writable = await entry.handle.createWritable({ keepExistingData: false });
        return filePath;
      } catch (error) {
        entry.handle = null;
        entry.writable = null;
        toast('Could not stream to the chosen folder; downloading normally instead.');
      }
    }
    return filePath;
  }

  async function browserWriteChunk(transferId, offset, bytes) {
    var entry = browserFiles[transferId];
    if (!entry) throw new Error('File transfer was not started');
    var start = Number(offset) || 0;
    if (entry.writable) await entry.writable.write(bytes);
    else entry.chunks.push(bytes.slice());
    entry.written = Math.max(entry.written, start + bytes.length);
    return entry.written;
  }

  async function browserFinishFile(transferId) {
    var entry = browserFiles[transferId];
    if (!entry) throw new Error('File transfer was not started');
    if (entry.writable) {
      await entry.writable.close();
      var file = await entry.handle.getFile();
      state.fileUrls[entry.path] = URL.createObjectURL(file);
      return entry.path;
    }
    var blob = new Blob(entry.chunks, { type: entry.mime || '' });
    var url = URL.createObjectURL(blob);
    state.fileUrls[entry.path] = url;
    var anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = entry.name;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    return entry.path;
  }

  function randomId() {
    if (window.crypto && typeof window.crypto.randomUUID === 'function') return window.crypto.randomUUID();
    if (window.crypto && typeof window.crypto.getRandomValues === 'function') {
      var bytes = new Uint8Array(16);
      window.crypto.getRandomValues(bytes);
      return Array.prototype.map.call(bytes, function (b) { return b.toString(16).padStart(2, '0'); }).join('');
    }
    return Date.now().toString(36) + Math.random().toString(36).slice(2);
  }

  function normalizeAccountName(value) {
    return String(value || '').trim().replace(/\s+/g, ' ').toLowerCase();
  }

  function isCypherusName(value) {
    return normalizeAccountName(value) === normalizeAccountName(ADMIN_ACCOUNT_NAME);
  }

  function isAdminAccount(account) {
    return !!account && isCypherusName(account.name);
  }

  function canManageChat() {
    return isAdminAccount(state.account) || state.devMode;
  }

  function canDeleteMessage(message) {
    if (!message) return false;
    if (state.self && message.from === state.self.userId) return true;
    return canManageChat();
  }

  function findMessageById(id) {
    if (!id) return null;
    var keys = Object.keys(state.history);
    for (var i = 0; i < keys.length; i++) {
      var list = state.history[keys[i]] || [];
      for (var j = 0; j < list.length; j++) {
        if (list[j] && list[j].id === id) return list[j];
      }
    }
    return null;
  }

  function safeColor(value) {
    return /^#[0-9a-fA-F]{6}$/.test(String(value || '')) ? String(value) : '#23a55a';
  }

  function randomSalt() {
    var bytes = new Uint8Array(16);
    if (window.crypto && window.crypto.getRandomValues) window.crypto.getRandomValues(bytes);
    else for (var i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
    return Array.prototype.map.call(bytes, function (b) { return b.toString(16).padStart(2, '0'); }).join('');
  }

  function fallbackHash(text) {
    var first = 5381;
    var second = 52711;
    for (var i = 0; i < text.length; i++) {
      var code = text.charCodeAt(i);
      first = ((first * 33) + code) >>> 0;
      second = ((second * 33) + code) >>> 0;
    }
    return first.toString(16).padStart(8, '0') + second.toString(16).padStart(8, '0');
  }

  async function hashPassword(password, salt) {
    var value = salt + ':' + password + ':looey-circus';
    if (window.crypto && window.crypto.subtle && typeof TextEncoder !== 'undefined') {
      try {
        var digest = await window.crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
        return Array.prototype.map.call(new Uint8Array(digest), function (b) { return b.toString(16).padStart(2, '0'); }).join('');
      } catch (e) {}
    }
    return fallbackHash(value);
  }

  async function setAccountPassword(account, password) {
    var salt = randomSalt();
    account.passwordHash = salt + ':' + await hashPassword(password, salt);
  }

  async function checkAccountPassword(account, password) {
    if (!account.passwordHash || typeof password !== 'string') return false;
    var parts = account.passwordHash.split(':');
    if (parts.length !== 2) return false;
    return (await hashPassword(password, parts[0])) === parts[1];
  }

  function escapeHtml(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function avatarHtml(profile, sizeClass) {
    var color = safeColor(profile && profile.color);
    var className = 'avatar' + (sizeClass ? ' ' + sizeClass : '');
    var picture = profile && typeof profile.avatar === 'string' && /^data:image\//.test(profile.avatar)
      ? profile.avatar.slice(0, 60000)
      : '';
    if (picture) {
      return '<span class="' + className + '" style="--avatar-color:' + color + '"><img src="' + picture + '" alt=""></span>';
    }
    var icon = profile && profile.icon ? profile.icon : '👤';
    return '<span class="' + className + '" style="--avatar-color:' + color + '">' + escapeHtml(icon) + '</span>';
  }

  function formatText(value) {
    return escapeHtml(value).replace(/\r?\n/g, '<br>');
  }

  function formatTime(ts) {
    try {
      return new Date(Number(ts)).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    } catch (e) {
      return '';
    }
  }

  function formatBytes(bytes) {
    var value = Number(bytes) || 0;
    if (value < 1024) return value + ' B';
    var units = ['KB', 'MB', 'GB', 'TB', 'PB'];
    var index = -1;
    while (value >= 1024 && index < units.length - 1) { value /= 1024; index++; }
    return value.toFixed(value >= 10 ? 0 : 1) + ' ' + units[index];
  }

  function findFileRecord(transferId) {
    var keys = Object.keys(state.history);
    for (var i = 0; i < keys.length; i++) {
      var list = state.history[keys[i]];
      for (var j = list.length - 1; j >= 0; j--) {
        var item = list[j];
        if (item && item.kind === 'file' && item.file && item.file.transferId === transferId) return item;
      }
    }
    return null;
  }

  function persistRecord(record) {
    var keys = Object.keys(state.history);
    for (var i = 0; i < keys.length; i++) {
      var list = state.history[keys[i]];
      if (list.indexOf(record) !== -1) {
        try { localStorage.setItem(historyKey(keys[i]), JSON.stringify(list)); } catch (e) {}
        if (state.active === keys[i]) renderMessages();
        return;
      }
    }
  }

  function queueFileTask(transferId, task) {
    var previous = state.fileWriteChain[transferId] || Promise.resolve();
    var next = previous.then(task, task);
    state.fileWriteChain[transferId] = next.catch(function () {});
    return next;
  }

  function normalizeBytes(payload) {
    if (payload instanceof ArrayBuffer) return new Uint8Array(payload);
    if (ArrayBuffer.isView(payload)) return new Uint8Array(payload.buffer, payload.byteOffset, payload.byteLength);
    if (Array.isArray(payload)) return new Uint8Array(payload);
    if (payload && typeof payload === 'object') {
      if (Array.isArray(payload.data)) return new Uint8Array(payload.data);
      var keys = Object.keys(payload);
      if (keys.length && keys.every(function (key) { return /^\d+$/.test(key); })) {
        var highest = -1;
        for (var i = 0; i < keys.length; i++) {
          var numericKey = Number(keys[i]);
          if (numericKey > highest) highest = numericKey;
        }
        var bytes = new Uint8Array(highest + 1);
        for (var j = 0; j < keys.length; j++) bytes[Number(keys[j])] = payload[keys[j]];
        return bytes;
      }
    }
    return null;
  }

  function applyFileMessage(message, record) {
    var file = record.file;
    if (!file) return;

    if (message.error) {
      file.status = 'failed';
      persistRecord(record);
      return;
    }

    if (message.data) {
      var payload = message.data;
      queueFileTask(file.transferId, async function () {
        var bytes;
        if (typeof Blob !== 'undefined' && payload instanceof Blob) {
          bytes = new Uint8Array(await payload.arrayBuffer());
        } else {
          bytes = normalizeBytes(payload);
        }
        if (!bytes) {
          file.debug = JSON.stringify({
            type: Object.prototype.toString.call(payload),
            keys: payload && typeof payload === 'object' ? Object.keys(payload).slice(0, 8) : [],
            sample: String(payload).slice(0, 120)
          });
          throw new Error('Unrecognized file chunk format');
        }
        var written = await browserWriteChunk(file.transferId, Number(message.offset) || 0, bytes);
        file.received = Math.max(file.received || 0, Number(written) || 0);
        file.progress = file.size ? Math.min(1, file.received / file.size) : 1;
        persistRecord(record);
      }).catch(function (error) {
        file.status = 'failed';
        persistRecord(record);
        toast('Incoming file failed: ' + (error && error.message ? error.message : String(error)));
      });
      return;
    }

    if (message.done) {
      queueFileTask(file.transferId, function () {
        return browserFinishFile(file.transferId).then(function (filePath) {
          file.path = filePath || file.path;
          file.status = 'done';
          file.received = file.size;
          file.progress = 1;
          persistRecord(record);
          toast('Saved ' + file.fileName + ' in this browser');
        });
      }).catch(function (error) {
        file.status = 'failed';
        persistRecord(record);
        toast('Incoming file failed: ' + (error && error.message ? error.message : String(error)));
      });
    }
  }

  function loadStore() {
    var store = { accounts: [], activeId: null };
    try {
      var parsed = JSON.parse(localStorage.getItem(STORE_KEY) || '{}');
      if (parsed && Array.isArray(parsed.accounts)) {
        store.accounts = parsed.accounts.filter(function (a) {
          return a && typeof a === 'object' && typeof a.id === 'string';
        }).map(function (a) {
          return {
            id: a.id,
            name: typeof a.name === 'string' && a.name.trim() ? a.name.slice(0, 32) : 'Guest',
            icon: typeof a.icon === 'string' && a.icon.trim() ? a.icon.slice(0, 8) : '💬',
            color: safeColor(a.color),
            key: typeof a.key === 'string' ? a.key : '',
            userId: typeof a.userId === 'string' ? a.userId : '',
            passwordHash: typeof a.passwordHash === 'string' ? a.passwordHash : '',
            autoLogin: a.autoLogin !== false,
            temporary: a.temporary === true,
            avatar: typeof a.avatar === 'string' && /^data:image\//.test(a.avatar) ? a.avatar.slice(0, 60000) : ''
          };
        });
        store.activeId = typeof parsed.activeId === 'string' ? parsed.activeId : null;
      }
    } catch (e) {}

    if (!store.accounts.length) {
      var legacy = null;
      try { legacy = JSON.parse(localStorage.getItem(LEGACY_PROFILE_KEY) || 'null'); } catch (e) {}
      if (legacy && typeof legacy === 'object') {
        var account = {
          id: 'acc_' + randomId(),
          name: typeof legacy.name === 'string' && legacy.name.trim() ? legacy.name.slice(0, 32) : 'Guest',
          icon: typeof legacy.icon === 'string' && legacy.icon.trim() ? legacy.icon.slice(0, 8) : '💬',
          color: safeColor(legacy.color),
          key: '',
          userId: '',
          passwordHash: '',
          autoLogin: false,
          temporary: false,
          avatar: ''
        };
        store.accounts.push(account);
        store.activeId = account.id;
        try { localStorage.setItem(STORE_KEY, JSON.stringify(store)); } catch (e) {}
      }
    }

    if (store.accounts.some(function (account) { return account.temporary === true; })) {
      store.accounts = store.accounts.filter(function (account) { return account.temporary !== true; });
      if (!getAccountFromStore(store, store.activeId)) {
        store.activeId = store.accounts.length ? store.accounts[0].id : null;
      }
    }
    sanitizeStore(store);
    return store;
  }

  function sanitizeStore(store) {
    var changed = false;
    var clean = [];
    var usedIds = {};
    var usedNames = {};
    store.accounts.forEach(function (account) {
      var idKey = String(account.id || '').toLowerCase();
      var nameKey = normalizeAccountName(account.name);
      if (isCypherusName(account.name) || !idKey || usedIds[idKey] || (nameKey && usedNames[nameKey])) {
        changed = true;
        return;
      }
      usedIds[idKey] = true;
      if (nameKey) usedNames[nameKey] = true;
      clean.push(account);
    });
    if (clean.length !== store.accounts.length) changed = true;
    store.accounts = clean;
    if (!getAccountFromStore(store, store.activeId)) {
      store.activeId = clean.length ? clean[0].id : null;
      changed = true;
    }
    if (changed) {
      try { localStorage.setItem(STORE_KEY, JSON.stringify(store)); } catch (e) {}
    }
  }

  function getAccountFromStore(store, id) {
    for (var i = 0; i < store.accounts.length; i++) {
      if (store.accounts[i].id === id) return store.accounts[i];
    }
    return null;
  }

  function saveStore() {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(state.store)); } catch (e) {}
  }

  function deleteTemporaryAccount(id, notify) {
    var account = getAccount(id);
    if (!account || !account.temporary) return false;
    var userId = (state.self && state.account && state.account.id === id) ? state.self.userId : (account.userId || '');
    state.store.accounts = state.store.accounts.filter(function (item) { return item.id !== id; });
    if (state.store.activeId === id) {
      state.store.activeId = state.store.accounts.length ? state.store.accounts[0].id : null;
    }
    if (state.account && state.account.id === id) state.account = null;
    saveStore();
    if (userId) {
      try { localStorage.removeItem(RELATIONSHIP_PREFIX + state.roomId + '.' + userId); } catch (e) {}
    }
    if (notify !== false) toast('Temporary account deleted.');
    return true;
  }

  function purgeCypherusAccounts() {
    var removed = state.store.accounts.filter(function (account) { return isAdminAccount(account); });
    if (!removed.length) return 0;
    var wasActive = state.account && isAdminAccount(state.account);
    state.store.accounts = state.store.accounts.filter(function (account) { return !isAdminAccount(account); });
    if (!getAccount(state.store.activeId)) {
      state.store.activeId = state.store.accounts.length ? state.store.accounts[0].id : null;
    }
    if (wasActive) {
      state.account = null;
      if (state.room) leaveRoom().catch(function () {});
    }
    saveStore();
    renderAccountList();
    renderAdminAccounts();
    return removed.length;
  }

  function getAccount(id) {
    for (var i = 0; i < state.store.accounts.length; i++) {
      if (state.store.accounts[i].id === id) return state.store.accounts[i];
    }
    return null;
  }

  function currentOrFirstAccount() {
    return getAccount(state.store.activeId) || state.store.accounts[0] || null;
  }

  function readAccountForm() {
    var custom = $('custom-icon').value.trim();
    return {
      name: $('display-name').value.trim().slice(0, 32) || 'Guest',
      icon: (custom || state.selectedEmoji || '💬').slice(0, 8),
      color: safeColor($('accent').value),
      avatar: state.pendingAvatar || '',
      password: $('account-password').value,
      autoLogin: !!$('stay-signed-in').checked
    };
  }

  function nameTaken(name, exceptId) {
    var value = normalizeAccountName(name);
    for (var i = 0; i < state.store.accounts.length; i++) {
      var account = state.store.accounts[i];
      if (account.id !== exceptId && normalizeAccountName(account.name) === value) return true;
    }
    return false;
  }

  function renderEmojiPicker() {
    var picker = $('emoji-picker');
    picker.innerHTML = '';
    EMOJIS.forEach(function (emoji) {
      var button = document.createElement('button');
      button.type = 'button';
      button.className = 'emoji-button' + (emoji === state.selectedEmoji ? ' selected' : '');
      button.textContent = emoji;
      button.setAttribute('aria-label', 'Use ' + emoji + ' as icon');
      button.addEventListener('click', function () {
        state.selectedEmoji = emoji;
        state.pendingAvatar = '';
        $('custom-icon').value = '';
        renderEmojiPicker();
        updateAvatarPreview();
      });
      picker.appendChild(button);
    });
  }

  function updateAvatarPreview() {
    var custom = $('custom-icon').value.trim();
    var icon = custom || state.selectedEmoji || '💬';
    var preview = $('avatar-preview');
    preview.style.setProperty('--avatar-color', safeColor($('accent').value));
    if (state.pendingAvatar) preview.innerHTML = '<img src="' + state.pendingAvatar + '" alt="">';
    else preview.textContent = icon;
  }

  function fillAccountForm(account) {
    var profile = account || { name: '', icon: '💬', color: '#23a55a', avatar: '' };
    state.pendingAvatar = profile.avatar || '';
    $('display-name').value = profile.name;
    $('account-password').value = '';
    $('stay-signed-in').checked = account ? account.autoLogin !== false : true;
    $('accent').value = safeColor(profile.color);
    if (EMOJIS.indexOf(profile.icon) !== -1) {
      state.selectedEmoji = profile.icon;
      $('custom-icon').value = '';
    } else {
      state.selectedEmoji = '💬';
      $('custom-icon').value = profile.icon === '💬' ? '' : profile.icon;
    }
    renderEmojiPicker();
    updateAvatarPreview();
  }

  function showAccountForm(accountId) {
    var editing = !!accountId;
    var account = editing ? getAccount(accountId) : null;
    state.editingAccountId = editing ? accountId : null;
    $('account-list-panel').hidden = true;
    $('account-form-panel').hidden = false;
    $('account-form-title').textContent = editing ? 'Edit account' : 'Create account';
    $('save-account').textContent = editing ? 'Save account' : 'Create & join';
    $('cancel-account').hidden = state.store.accounts.length === 0;
    $('account-password-label').textContent = editing ? 'New password (blank = keep)' : 'Password';
    $('account-password').placeholder = editing ? 'Leave blank to keep current password' : 'At least 4 characters';
    $('account-password').required = !editing;
    fillAccountForm(account);
    $('display-name').focus();
  }

  function showAccountList() {
    $('account-form-panel').hidden = true;
    $('account-list-panel').hidden = false;
    renderAccountList();
  }

  function renderAccountList() {
    var list = $('account-list');
    list.innerHTML = '';
    $('account-empty').hidden = state.store.accounts.length > 0;

    state.store.accounts.forEach(function (account) {
      var row = document.createElement('div');
      row.className = 'account-row';
      row.innerHTML =
        avatarHtml(account, '') +
        '<span class="account-meta"><strong>' + escapeHtml(account.name || 'Guest') + '</strong>' +
        '<small>' + (isAdminAccount(account) ? 'Admin · ' : '') + (account.temporary ? 'Temporary · deleted when you leave · ' : 'Saved identity · ') + escapeHtml(String(account.id).replace('acc_', '').slice(0, 8)) + '</small></span>' +
        '<span class="account-actions">' +
          '<button class="button primary small" type="button" data-account-action="join" data-account-id="' + escapeHtml(account.id) + '">Log in</button>' +
          '<button class="button ghost small" type="button" data-account-action="edit" data-account-id="' + escapeHtml(account.id) + '">Edit</button>' +
        '</span>';
      list.appendChild(row);
    });
  }

  var toastTimer = null;
  function toast(message) {
    var el = $('toast');
    if (!el) return;
    el.textContent = String(message);
    el.hidden = false;
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.hidden = true; }, 4200);
  }

  var APP_VERSION = String(CONFIG.appVersion || 'dev');
  var UPDATE_URL = String(CONFIG.updateUrl || 'version.json');
  var UPDATE_SEEN_KEY = 'gcchat.v1.seenVersion';
  var updateCheckTimer = null;

  function showUpdateBanner(version) {
    var banner = $('update-banner');
    var text = $('update-banner-text');
    if (!banner) return;
    if (text) text.textContent = 'LLCord update available' + (version ? ' (' + version + ')' : '') + '. Refresh to load it.';
    banner.hidden = false;
  }

  function hideUpdateBanner() {
    var banner = $('update-banner');
    if (banner) banner.hidden = true;
  }

  async function checkForUpdate(manual) {
    try {
      var url = UPDATE_URL + (UPDATE_URL.indexOf('?') === -1 ? '?' : '&') + 't=' + Date.now();
      var res = await fetch(url, { cache: 'no-store' });
      if (!res.ok) { if (manual) toast('Could not check for updates.'); return; }
      var data = await res.json();
      var remote = String((data && (data.version || data.build || data.sha)) || '').trim();
      if (!remote) { if (manual) toast('No update version found.'); return; }
      if (remote !== APP_VERSION) {
        try { localStorage.setItem(UPDATE_SEEN_KEY, remote); } catch (e) {}
        showUpdateBanner(remote);
        if (manual) toast('Update available: ' + remote);
      } else {
        hideUpdateBanner();
        if (manual) toast('You are on the latest version.');
      }
    } catch (e) {
      if (manual) toast('Could not check for updates.');
    }
  }

  function startUpdateChecks() {
    var btn = $('update-reload');
    var dismiss = $('update-dismiss');
    if (btn) btn.addEventListener('click', function () {
      try { window.location.reload(); } catch (e) { window.location.href = window.location.href; }
    });
    if (dismiss) dismiss.addEventListener('click', hideUpdateBanner);
    checkForUpdate(false);
    if (updateCheckTimer) clearInterval(updateCheckTimer);
    updateCheckTimer = setInterval(function () { checkForUpdate(false); }, 5 * 60 * 1000);
    window.addEventListener('focus', function () { checkForUpdate(false); });
  }

  function cloneTitleMap(source) {
    var result = {};
    if (source && typeof source === 'object' && !Array.isArray(source)) {
      for (var key in source) {
        if (Object.prototype.hasOwnProperty.call(source, key)) result[key] = String(source[key]).slice(0, 60);
      }
    }
    return result;
  }

  function emptyRelationships() {
    return { accepted: {}, blocked: {}, requests: {} };
  }

  function relationshipKey() {
    return RELATIONSHIP_PREFIX + state.roomId + '.' + (state.self ? state.self.userId : 'guest');
  }

  function normalizeProfile(value) {
    var source = value || {};
    var avatar = typeof source.avatar === 'string' && /^data:image\//.test(source.avatar)
      ? source.avatar.slice(0, 60000)
      : '';
    return {
      name: String(source.name || 'Member').trim().slice(0, 32) || 'Member',
      icon: String(source.icon || '👤').slice(0, 8) || '👤',
      color: safeColor(source.color),
      avatar: avatar
    };
  }

  function normalizeRequestMessage(value, from) {
    var source = value || {};
    var text = typeof source.text === 'string' ? source.text.slice(0, 4000) : '';
    return {
      id: typeof source.id === 'string' ? source.id.slice(0, 120) : randomId(),
      from: typeof source.from === 'string' ? source.from : from,
      to: typeof source.to === 'string' ? source.to : (state.self ? state.self.userId : null),
      name: String(source.name || 'Member').slice(0, 32),
      icon: String(source.icon || '💬').slice(0, 8),
      color: safeColor(source.color),
      avatar: typeof source.avatar === 'string' && /^data:image\//.test(source.avatar) ? source.avatar.slice(0, 60000) : '',
      text: text,
      ts: Number(source.ts) || Date.now(),
      kind: 'dm',
      channel: '',
      replyTo: parseReplyTo(source.replyTo)
    };
  }

  function normalizeRequest(value) {
    var source = value || {};
    var profile = normalizeProfile(source);
    var messagesRaw = Array.isArray(source.messages) ? source.messages : [];
    var messages = [];
    for (var i = Math.max(0, messagesRaw.length - REQUEST_LIMIT); i < messagesRaw.length; i++) {
      messages.push(normalizeRequestMessage(messagesRaw[i], ''));
    }
    var last = messages[messages.length - 1] || null;
    return {
      direction: source.direction === 'outgoing' ? 'outgoing' : 'incoming',
      ts: Number(source.ts) || (last ? last.ts : Date.now()),
      name: profile.name,
      icon: profile.icon,
      color: profile.color,
      avatar: profile.avatar,
      text: typeof source.text === 'string' ? source.text.slice(0, 4000) : (last ? last.text : ''),
      messages: messages
    };
  }

  function loadRelationships() {
    var data = emptyRelationships();
    try {
      var parsed = JSON.parse(localStorage.getItem(relationshipKey()) || '{}');
      if (parsed && typeof parsed === 'object') {
        var accepted = parsed.accepted || {};
        var blocked = parsed.blocked || {};
        var requests = parsed.requests || {};
        Object.keys(accepted).forEach(function (id) { data.accepted[id] = normalizeProfile(accepted[id]); });
        Object.keys(blocked).forEach(function (id) { data.blocked[id] = normalizeProfile(blocked[id]); });
        Object.keys(requests).forEach(function (id) { data.requests[id] = normalizeRequest(requests[id]); });
      }
    } catch (e) {}
    return data;
  }

  function saveRelationships() {
    try { localStorage.setItem(relationshipKey(), JSON.stringify(state.relationships)); } catch (e) {}
  }

  function migrateAcceptedFromHistory() {
    if (!state.self) return;
    var prefix = 'gcchat.v1.history.' + state.roomId + '.';
    var changed = false;
    for (var i = 0; i < localStorage.length; i++) {
      var key = localStorage.key(i);
      if (!key || key.indexOf(prefix) !== 0) continue;
      var userId = key.slice(prefix.length);
      if (!userId || userId === ROOM_CONVERSATION || isChannelConversation(userId) || userId === state.self.userId) continue;
      if (state.relationships.blocked[userId] || state.relationships.accepted[userId]) continue;
      var profile = profileFromHistory(userId);
      state.relationships.accepted[userId] = normalizeProfile(profile || { name: 'Member ' + userId.slice(0, 6) });
      changed = true;
    }
    if (changed) saveRelationships();
  }

  function isDmConversation(conversation) {
    return !!conversation && conversation !== ROOM_CONVERSATION && !isChannelConversation(conversation);
  }

  function isAccepted(userId) {
    return !!userId && !!state.relationships.accepted[userId];
  }

  function isBlocked(userId) {
    return !!userId && !!state.relationships.blocked[userId];
  }

  function profileFromRelationship(userId) {
    if (state.relationships.requests[userId]) return normalizeProfile(state.relationships.requests[userId]);
    if (state.relationships.accepted[userId]) return normalizeProfile(state.relationships.accepted[userId]);
    if (state.relationships.blocked[userId]) return normalizeProfile(state.relationships.blocked[userId]);
    return null;
  }

  function rememberRequest(userId, record, direction) {
    if (!userId || !record || isBlocked(userId)) return false;
    var existing = state.relationships.requests[userId];
    if (existing && existing.direction !== direction) existing = null;
    var request = existing || { direction: direction, ts: Number(record.ts) || Date.now(), messages: [] };
    var profile = direction === 'outgoing' ? normalizeProfile(profileFor(userId)) : normalizeProfile(record);
    request.direction = direction;
    request.name = profile.name;
    request.icon = profile.icon;
    request.color = profile.color;
    request.avatar = profile.avatar;
    var message = normalizeRequestMessage(record, record.from);
    var duplicate = false;
    for (var i = 0; i < request.messages.length; i++) {
      if (request.messages[i].id === message.id) { duplicate = true; break; }
    }
    if (!duplicate) {
      request.messages.push(message);
      while (request.messages.length > REQUEST_LIMIT) request.messages.shift();
    }
    request.text = message.text || 'Sent an attachment';
    request.ts = Math.max(Number(request.ts) || 0, message.ts);
    state.relationships.requests[userId] = request;
    saveRelationships();
    renderSidebar();
    return true;
  }

  function sendRequestAction(userId, action, record) {
    if (!state.chatAction || !state.self || !userId) return;
    var payload = {
      kind: 'dm-request',
      id: randomId(),
      action: action,
      from: state.self.userId,
      to: userId,
      name: state.account ? state.account.name : 'Member',
      icon: state.account ? state.account.icon : '💬',
      color: state.account ? state.account.color : '#23a55a',
      avatar: state.account ? state.account.avatar || '' : '',
      ts: Date.now()
    };
    if (record) payload.message = normalizeRequestMessage(record, state.self.userId);
    state.chatAction.send(payload, { target: userId }).catch(function (error) {
      toast('Request could not be delivered: ' + (error && error.message ? error.message : String(error)));
    });
  }

  function addRequestMessagesToHistory(userId, request) {
    if (!request || !Array.isArray(request.messages)) return;
    request.messages.forEach(function (message) { addHistory(userId, normalizeRequestMessage(message, message.from)); });
  }

  function finalizeRequest(userId, replyToSender, openChat) {
    var request = state.relationships.requests[userId];
    if (!request) return;
    var direction = request.direction;
    var live = state.profileState && state.profileState.getAll ? state.profileState.getAll()[userId] : null;
    var acceptedProfile = (direction === 'outgoing' && live) ? normalizeProfile(live) : normalizeProfile(request);
    state.relationships.accepted[userId] = acceptedProfile;
    delete state.relationships.requests[userId];
    addRequestMessagesToHistory(userId, request);
    saveRelationships();
    if (replyToSender) sendRequestAction(userId, 'accept');
    renderMembers();
    renderMessages();
    if (openChat) openConversation(userId);
    toast('Direct messages with ' + (acceptedProfile.name || 'this member') + ' are ready.');
  }

  function handleRequestAction(message, from) {
    if (!message || !state.self || message.to !== state.self.userId) return;
    if (isBlocked(from)) return;
    var action = String(message.action || '');
    var incoming = message.message ? normalizeRequestMessage(message.message, from) : null;

    if (action === 'new') {
      if (!incoming || !incoming.text.trim()) return;
      if (isAccepted(from)) {
        addHistory(from, incoming);
        if (state.active === from) renderMessages();
        else markUnread(from);
        return;
      }
      if (rememberRequest(from, incoming, 'incoming')) {
        toast((incoming.name || 'Someone') + ' sent you a message request');
      }
      return;
    }

    if (action === 'accept') {
      var outgoing = state.relationships.requests[from];
      if (outgoing && outgoing.direction === 'outgoing') {
        finalizeRequest(from, false, false);
        if (state.active === from) renderMessages();
        toast((outgoing.name || 'They') + ' accepted your message request.');
      } else if (incoming) {
        addHistory(from, incoming);
        renderMembers();
        if (state.active === from) renderMessages();
      }
      return;
    }

    if (action === 'ignore') {
      if (state.relationships.requests[from]) {
        delete state.relationships.requests[from];
        saveRelationships();
        renderSidebar();
        toast('Your message request was not accepted.');
      }
      return;
    }

    if (action === 'block') {
      blockUser(from, message, false);
      toast('You can no longer message this person.');
    }
  }

  function ignoreRequest(userId) {
    var request = state.relationships.requests[userId];
    if (!request || request.direction !== 'incoming') return;
    delete state.relationships.requests[userId];
    saveRelationships();
    sendRequestAction(userId, 'ignore');
    renderSidebar();
    renderMessages();
    toast('Message request ignored.');
  }

  function cancelRequest(userId) {
    var request = state.relationships.requests[userId];
    if (!request || request.direction !== 'outgoing') return;
    delete state.relationships.requests[userId];
    saveRelationships();
    sendRequestAction(userId, 'ignore');
    renderSidebar();
    renderMessages();
    toast('Message request cancelled.');
  }

  function handleRequestListClick(event) {
    var button = event.target.closest ? event.target.closest('[data-request-action]') : null;
    if (!button) return;
    var userId = button.dataset.requestId;
    var action = button.dataset.requestAction;
    if (!userId) return;
    if (action === 'accept') finalizeRequest(userId, true, true);
    else if (action === 'ignore') ignoreRequest(userId);
    else if (action === 'block') blockUser(userId, null, true);
    else if (action === 'cancel') cancelRequest(userId);
  }

  function blockUser(userId, profile, notify) {
    if (!userId) return;
    state.relationships.blocked[userId] = normalizeProfile(profile || profileFor(userId));
    delete state.relationships.accepted[userId];
    delete state.relationships.requests[userId];
    delete state.history[userId];
    try { localStorage.removeItem(historyKey(userId)); } catch (e) {}
    delete state.unread[userId];
    if (state.active === userId) state.active = ROOM_CONVERSATION;
    saveRelationships();
    if (notify !== false) sendRequestAction(userId, 'block');
    renderMembers();
    renderMessages();
    toast('Person blocked. Their messages will be ignored.');
  }

  function unblockUser(userId) {
    if (!userId || !state.relationships.blocked[userId]) return;
    delete state.relationships.blocked[userId];
    saveRelationships();
    renderMembers();
    renderMessages();
    toast('Person unblocked.');
  }

  function migrateLegacyRoomData(settings) {
    if (LEGACY_ROOM_ID === ROOM_ID) return;
    var oldPrefix = 'gcchat.v1.history.' + LEGACY_ROOM_ID + '.';
    var newPrefix = 'gcchat.v1.history.' + ROOM_ID + '.';
    for (var i = localStorage.length - 1; i >= 0; i--) {
      var key = localStorage.key(i);
      if (!key || key.indexOf(oldPrefix) !== 0) continue;
      var suffix = key.slice(oldPrefix.length);
      var target = newPrefix + suffix;
      var value = localStorage.getItem(key);
      if (value !== null && localStorage.getItem(target) === null) {
        try { localStorage.setItem(target, value); } catch (e) {}
      }
      try { localStorage.removeItem(key); } catch (e) {}
    }
    if (settings.roomId === LEGACY_ROOM_ID) settings.roomId = ROOM_ID;
    if (settings.roomTitles && Object.prototype.hasOwnProperty.call(settings.roomTitles, LEGACY_ROOM_ID)) {
      if (!Object.prototype.hasOwnProperty.call(settings.roomTitles, ROOM_ID)) {
        settings.roomTitles[ROOM_ID] = settings.roomTitles[LEGACY_ROOM_ID];
      }
      delete settings.roomTitles[LEGACY_ROOM_ID];
    }
    if (settings.chatTitles) {
      Object.keys(settings.chatTitles).forEach(function (key) {
        var prefix = LEGACY_ROOM_ID + '|';
        if (key.indexOf(prefix) !== 0) return;
        var target = ROOM_ID + '|' + key.slice(prefix.length);
        if (!Object.prototype.hasOwnProperty.call(settings.chatTitles, target)) {
          settings.chatTitles[target] = settings.chatTitles[key];
        }
        delete settings.chatTitles[key];
      });
    }
  }

  function loadAdminSettings() {
    var settings = {};
    for (var key in DEFAULT_ADMIN) {
      settings[key] = key === 'roomTitles' || key === 'chatTitles' ? {} : DEFAULT_ADMIN[key];
    }
    try {
      var raw = localStorage.getItem(ADMIN_KEY);
      if (raw) {
        var saved = JSON.parse(raw);
        for (var savedKey in saved) {
          if (!Object.prototype.hasOwnProperty.call(settings, savedKey)) continue;
          if (savedKey === 'roomTitles' || savedKey === 'chatTitles') settings[savedKey] = cloneTitleMap(saved[savedKey]);
          else if (savedKey === 'categories') settings.categories = normalizeChannelCategories(saved[savedKey]);
          else settings[savedKey] = saved[savedKey];
        }
      }
    } catch (e) {}
    settings.pin = ADMIN_PIN;
    settings.categories = normalizeChannelCategories(settings.categories);
    settings.channelSyncTs = Number(settings.channelSyncTs) || 0;
    settings.groupIcon = String(settings.groupIcon || DEFAULT_ADMIN.groupIcon).slice(0, 8) || DEFAULT_ADMIN.groupIcon;
    settings.groupDescription = String(settings.groupDescription || DEFAULT_ADMIN.groupDescription).slice(0, 80) || DEFAULT_ADMIN.groupDescription;
    migrateLegacyRoomData(settings);
    try { localStorage.setItem(ADMIN_KEY, JSON.stringify(settings)); } catch (e) {}
    if (String(settings.appName || '').toLowerCase() === 'looeys little circus') {
      settings.appName = DEFAULT_ADMIN.appName;
    }
    return settings;
  }

  function saveAdminSettings() {
    try { localStorage.setItem(ADMIN_KEY, JSON.stringify(state.admin)); } catch (e) {}
  }

  function titleBucket(name) {
    if (!state.admin[name] || typeof state.admin[name] !== 'object' || Array.isArray(state.admin[name])) {
      state.admin[name] = {};
    }
    return state.admin[name];
  }

  function titleKey(conversation) {
    return state.roomId + '|' + (conversation || ROOM_CONVERSATION);
  }

  function normalizeChannelCategories(source) {
    if (!Array.isArray(source)) return [];
    return source.slice(0, 50).map(function (category) {
      var channels = Array.isArray(category && category.channels) ? category.channels.slice(0, 100) : [];
      return {
        id: String((category && category.id) || randomId()).slice(0, 80),
        name: String((category && category.name) || 'Category').trim().slice(0, 40) || 'Category',
        channels: channels.map(function (channel) {
          return {
            id: String((channel && channel.id) || randomId()).slice(0, 80),
            name: String((channel && channel.name) || 'channel').trim().slice(0, 40) || 'channel'
          };
        })
      };
    });
  }

  function channelList() {
    if (!Array.isArray(state.admin.categories)) state.admin.categories = [];
    return state.admin.categories;
  }

  function channelConversation(id) { return 'channel_' + String(id || ''); }
  function isChannelConversation(conversation) { return typeof conversation === 'string' && conversation.indexOf('channel_') === 0; }
  function conversationChannelId(conversation) { return isChannelConversation(conversation) ? conversation.slice('channel_'.length) : ''; }

  function findChannel(channelId) {
    if (!channelId) return null;
    var categories = channelList();
    for (var i = 0; i < categories.length; i++) {
      var channels = categories[i].channels || [];
      for (var j = 0; j < channels.length; j++) {
        if (channels[j].id === channelId) return { category: categories[i], channel: channels[j] };
      }
    }
    return null;
  }

  function channelName(channelId) {
    var found = findChannel(channelId);
    return found ? found.channel.name : 'channel';
  }

  function broadcastChannelMeta(request) {
    if (!state.chatAction) return;
    state.chatAction.send({
      kind: 'channels',
      id: randomId(),
      ts: Number(state.admin.channelSyncTs) || 0,
      categories: channelList(),
      request: !!request
    }).catch(function () {});
  }

  function saveChannelMeta() {
    state.admin.channelSyncTs = Math.max(Date.now(), (Number(state.admin.channelSyncTs) || 0) + 1);
    saveAdminSettings();
    renderSidebar();
    renderAdminChannelList();
    broadcastChannelMeta();
  }

  function roomTitle() {
    return titleBucket('roomTitles')[state.roomId] || ROOM_BRAND_NAME;
  }

  function groupIcon() {
    return state.admin.groupIcon || DEFAULT_ADMIN.groupIcon;
  }

  function groupDescription() {
    return state.admin.groupDescription || DEFAULT_ADMIN.groupDescription;
  }

  function applyGroupSettings() {
    var icon = $('group-icon');
    if (icon) icon.textContent = groupIcon();
    var description = $('group-channel-description');
    if (description) description.textContent = groupDescription();
    var edit = $('edit-group');
    if (edit) edit.hidden = !canManageChat();
  }

  function editDefaultGroup() {
    if (!canManageChat()) { toast('Only the Cypherus admin or dev mode can edit the group.'); return; }
    openAdmin();
    var field = $('admin-group-icon');
    if (field) field.focus();
  }

  function chatTitle(conversation) {
    var custom = titleBucket('chatTitles')[titleKey(conversation)];
    if (custom) return custom;
    if (conversation === ROOM_CONVERSATION) return 'Room chat';
    var channelId = conversationChannelId(conversation);
    if (channelId) return '#' + channelName(channelId);
    var profile = profileFor(conversation);
    return 'DM with ' + (profile ? profile.name : 'member');
  }

  function applyTitles() {
    if (!$('room-label')) return;
    var title = roomTitle();
    $('room-label').textContent = title;
    var channelLabel = $('room-channel-label');
    if (channelLabel) channelLabel.textContent = title;
    renderSidebar();
    updateAdminControls();
  }

  function updateAdminControls() {
    var allowed = canManageChat();
    var roomButton = $('rename-room');
    var chatButton = $('rename-chat');
    var groupButton = $('edit-group');
    if (roomButton) roomButton.hidden = !allowed;
    if (chatButton) chatButton.hidden = !allowed;
    if (groupButton) groupButton.hidden = !allowed;
  }

  function renameRoom() {
    if (!canManageChat()) { toast('Only the Cypherus admin can rename rooms.'); return; }
    var next = window.prompt('Room name shown in this app:', roomTitle());
    if (next === null) return;
    titleBucket('roomTitles')[state.roomId] = next.trim().slice(0, 60) || state.roomId;
    saveAdminSettings();
    applyTitles();
    renderMessages();
    toast('Room renamed on this device.');
  }

  function renameChatTitle() {
    if (!canManageChat()) { toast('Only the Cypherus admin can rename chats.'); return; }
    var next = window.prompt('Chat title:', chatTitle(state.active));
    if (next === null) return;
    var value = next.trim().slice(0, 60);
    if (state.active === ROOM_CONVERSATION) {
      if (value) titleBucket('chatTitles')[titleKey(ROOM_CONVERSATION)] = value;
      else delete titleBucket('chatTitles')[titleKey(ROOM_CONVERSATION)];
    } else {
      if (value) titleBucket('chatTitles')[titleKey(state.active)] = value;
      else delete titleBucket('chatTitles')[titleKey(state.active)];
    }
    saveAdminSettings();
    renderMessages();
    toast('Chat title saved on this device.');
  }

  function applyAdminSettings() {
    var settings = state.admin;
    var name = settings.appName || DEFAULT_ADMIN.appName;
    document.title = name;
    var nameNodes = document.querySelectorAll('[data-app-name]');
    for (var i = 0; i < nameNodes.length; i++) nameNodes[i].textContent = name;
    if (settings.logo) {
      var logoNodes = document.querySelectorAll('[data-app-logo]');
      for (var j = 0; j < logoNodes.length; j++) logoNodes[j].src = settings.logo;
    }
    var style = document.documentElement.style;
    style.setProperty('--accent', safeColor(settings.accent));
    style.setProperty('--bg', safeColor(settings.bg));
    style.setProperty('--sidebar', safeColor(settings.sidebar));
    style.setProperty('--panel', safeColor(settings.panel));
    FILE_CHUNK_BYTES = Number(settings.chunk) || 524288;
    state.roomId = settings.roomId || ROOM_ID;
    state.password = settings.password || ROOM_PASSWORD;
    applyGroupSettings();
  }

  function historyKey(conversation) {
    return 'gcchat.v1.history.' + state.roomId + '.' + conversation;
  }

  function getHistory(conversation) {
    if (!state.history[conversation]) {
      var loaded = [];
      try {
        var raw = localStorage.getItem(historyKey(conversation));
        if (raw) {
          var parsed = JSON.parse(raw);
          if (Array.isArray(parsed)) {
            loaded = parsed.filter(function (m) { return m && typeof m === 'object'; });
            var sanitized = false;
            loaded.forEach(function (m) {
              if (m.file && typeof m.file.path === 'string' && m.file.path.indexOf('browser:') !== 0) {
                m.file.path = '';
                sanitized = true;
              }
            });
            if (sanitized) {
              try { localStorage.setItem(historyKey(conversation), JSON.stringify(loaded)); } catch (e) {}
            }
          }
        }
      } catch (e) {}
      state.history[conversation] = loaded;
    }
    return state.history[conversation];
  }

  function addHistory(conversation, message) {
    var list = getHistory(conversation);
    for (var i = 0; i < list.length; i++) {
      if (list[i].id === message.id) return false;
    }
    list.push(message);
    if (list.length > HISTORY_LIMIT) list.splice(0, list.length - HISTORY_LIMIT);
    try { localStorage.setItem(historyKey(conversation), JSON.stringify(list)); } catch (e) {}
    return true;
  }

  function markUnread(conversation) {
    state.unread[conversation] = (state.unread[conversation] || 0) + 1;
    renderMembers();
  }

  function clearUnread(conversation) {
    if (!state.unread[conversation]) return;
    delete state.unread[conversation];
    renderMembers();
  }

  function readFileAsDataURL(file) {
    return new Promise(function (resolve, reject) {
      var reader = new FileReader();
      reader.onload = function () { resolve(reader.result); };
      reader.onerror = function () { reject(new Error('Could not read that file')); };
      reader.readAsDataURL(file);
    });
  }

  function loadImage(src) {
    return new Promise(function (resolve, reject) {
      var image = new Image();
      image.onload = function () { resolve(image); };
      image.onerror = function () { reject(new Error('That image could not be opened')); };
      image.src = src;
    });
  }

  async function handleAvatarFile(event) {
    var file = event.target.files && event.target.files[0];
    event.target.value = '';
    if (!file) return;
    if (!/^image\//.test(file.type)) {
      toast('Please choose an image file.');
      return;
    }
    if (file.size > 12 * 1024 * 1024) {
      toast('That image is too large. Use one under 12 MB.');
      return;
    }

    try {
      var source = await readFileAsDataURL(file);
      var image = await loadImage(source);
      var canvas = document.createElement('canvas');
      canvas.width = 128;
      canvas.height = 128;
      var context = canvas.getContext('2d');
      var side = Math.min(image.naturalWidth || image.width, image.naturalHeight || image.height);
      var sx = ((image.naturalWidth || image.width) - side) / 2;
      var sy = ((image.naturalHeight || image.height) - side) / 2;
      context.drawImage(image, sx, sy, side, side, 0, 0, 128, 128);

      var result = canvas.toDataURL('image/jpeg', 0.78);
      if (result.length > 28000) result = canvas.toDataURL('image/jpeg', 0.6);
      state.pendingAvatar = result;
      $('custom-icon').value = '';
      state.selectedEmoji = '💬';
      renderEmojiPicker();
      updateAvatarPreview();
      toast('Profile picture ready. Save the account to keep it.');
    } catch (error) {
      toast('Could not use that image: ' + (error && error.message ? error.message : String(error)));
    }
  }

  async function autoJoin(account) {
    if (!account) return;
    state.store.activeId = account.id;
    saveStore();
    state.account = account;
    $('auto-join-name').textContent = account.name;
    $('auto-join-note').hidden = false;
    try {
      await startRoom(state.roomId, state.password, account);
    } catch (error) {
      toast('Could not join: ' + (error && error.message ? error.message : String(error)));
      showAccountList();
    } finally {
      $('auto-join-note').hidden = true;
    }
  }

  function makeIdentityLoader(account) {
    return async function () {
      if (account.key) {
        try {
          return await Trystero.importUserIdentity(account.key);
        } catch (e) {}
      }
      var fresh = await Trystero.createUserIdentity();
      try {
        account.key = Trystero.exportUserIdentity(fresh);
        saveStore();
      } catch (e) {}
      return fresh;
    };
  }

  async function startRoom(roomId, password, account) {
    if (state.room) await leaveRoom();

    state.account = account;

    var room = Trystero.joinRoom({
      appId: APP_ID,
      password: password,
      identity: makeIdentityLoader(account),
      relayConfig: {
        urls: [
          'wss://bucket.coracle.social',
          'wss://fanfares.nostr1.com',
          'wss://no.str.cr',
          'wss://nostr-01.yakihonne.com',
          'wss://nostr.azzamo.net'
        ]
      }
    }, roomId);

    var profileState = room.makeUserState('profile', { name: 'Guest', icon: '💬', color: '#23a55a', avatar: '' }, { maxBytes: 32768 });
    Promise.resolve(profileState.set({ name: account.name, icon: account.icon, color: account.color, avatar: account.avatar || '' }))
      .catch(function (error) { toast('Profile sync warning: ' + error.message); });

    var chatAction = room.makeAction('gc-chat-v1');
    var fileAction = room.makeAction('gc-file-v1', { maxPayloadBytes: 600000 });
    var voiceAction = room.makeAction('gc-voice-v1');

    state.room = room;
    state.profileState = profileState;
    state.chatAction = chatAction;
    state.fileAction = fileAction;
    state.voiceAction = voiceAction;
    state.roomId = roomId;
    state.password = password;
    state.active = ROOM_CONVERSATION;
    state.history = {};
    state.unread = {};

    profileState.onChange(function () {
      renderMembers();
      renderMessages();
    });

    chatAction.onMessage(function (message, context) {
      if (!message || typeof message !== 'object') return;
      var from = context && context.userId ? context.userId : message.from;
      if (!from || !state.self || from === state.self.userId) return;

      if (message.kind === 'channels') {
        var incomingTs = Number(message.ts) || 0;
        var localTs = Number(state.admin.channelSyncTs) || 0;
        if (incomingTs > localTs && Array.isArray(message.categories)) {
          state.admin.categories = normalizeChannelCategories(message.categories);
          state.admin.channelSyncTs = incomingTs;
          saveAdminSettings();
          renderSidebar();
          renderAdminChannelList();
          renderMessages();
          localTs = incomingTs;
        }
        if (message.request && localTs > incomingTs) broadcastChannelMeta(false);
        return;
      }

      if (message.kind === 'dm-request') {
        handleRequestAction(message, from);
        return;
      }

      var text = typeof message.text === 'string' ? message.text.slice(0, 4000) : '';
      if (!text.trim()) return;
      var channelId = message.kind === 'channel' ? String(message.channel || '').slice(0, 80) : '';
      if (message.kind === 'channel' && !channelId) return;

      var record = {
        id: typeof message.id === 'string' ? message.id : randomId(),
        from: from,
        to: typeof message.to === 'string' ? message.to : null,
        name: typeof message.name === 'string' ? message.name.slice(0, 32) : 'Guest',
        icon: typeof message.icon === 'string' ? message.icon.slice(0, 8) : '💬',
        color: safeColor(message.color),
        avatar: typeof message.avatar === 'string' && /^data:image\//.test(message.avatar) ? message.avatar.slice(0, 60000) : '',
        text: text,
        ts: Number(message.ts) || Date.now(),
        kind: message.kind === 'dm' ? 'dm' : (channelId ? 'channel' : 'room'),
        channel: channelId,
        replyTo: parseReplyTo(message.replyTo)
      };

      if (record.kind === 'dm') {
        if (record.to !== state.self.userId) return;
        if (isBlocked(from)) return;
        if (!isAccepted(from)) {
          if (rememberRequest(from, record, 'incoming')) {
            toast(record.name + ' sent you a message request');
          }
          return;
        }
        if (addHistory(from, record)) {
          if (state.active === from) renderMessages();
          else {
            markUnread(from);
            toast(record.name + ' sent you a direct message');
          }
        }
      } else {
        var conversation = record.kind === 'channel' ? channelConversation(record.channel) : ROOM_CONVERSATION;
        if (addHistory(conversation, record)) {
          if (state.active === conversation) renderMessages();
          else {
            markUnread(conversation);
            if (record.kind === 'channel') toast(record.name + ' sent a message in #' + channelName(record.channel));
          }
        }
      }
    });

    voiceAction.onMessage(function (message, peerId) { handleVoiceAction(message, peerId); });
    if (typeof room.onPeerStream === 'function') {
      room.onPeerStream(function (stream, peerId) { attachRemoteVoiceStream(peerId, stream); });
    }

    fileAction.onMessage(function (message, context) {
      if (!message || typeof message !== 'object') return;
      var from = context && context.userId ? context.userId : message.from;
      if (!from || !state.self || from === state.self.userId) return;

      if (message.kind === 'file' && message.file) {
        if (message.to && message.to !== state.self.userId) return;
        if (message.to && (isBlocked(from) || !isAccepted(from))) {
          toast((message.name || 'Someone') + ' sent a file. Accept their message request first.');
          return;
        }
        var incoming = message.file;
        var transferId = String(incoming.transferId || '');
        if (!transferId || findFileRecord(transferId)) return;

        var channelId = message.channel ? String(message.channel).slice(0, 80) : '';
        var conversation = channelId ? channelConversation(channelId) : (message.to ? from : ROOM_CONVERSATION);
        var record = {
          id: typeof message.id === 'string' ? message.id : randomId(),
          from: from,
          to: message.to || null,
          name: typeof message.name === 'string' ? message.name.slice(0, 32) : 'Guest',
          icon: typeof message.icon === 'string' ? message.icon.slice(0, 8) : '💬',
          color: safeColor(message.color),
          avatar: typeof message.avatar === 'string' && /^data:image\//.test(message.avatar) ? message.avatar.slice(0, 60000) : '',
          text: typeof message.text === 'string' ? message.text.slice(0, 4000) : '',
          ts: Number(message.ts) || Date.now(),
          kind: 'file',
          channel: channelId,
          replyTo: parseReplyTo(message.replyTo),
          file: {
            transferId: transferId,
            fileName: String(incoming.fileName || 'file').slice(0, 180),
            size: Number(incoming.size) || 0,
            mime: String(incoming.mime || ''),
            preview: typeof incoming.preview === 'string' && /^data:image\//.test(incoming.preview) ? incoming.preview : '',
            path: '',
            status: 'receiving',
            received: 0,
            progress: 0
          }
        };

        addHistory(conversation, record);
        state.incomingQueue[transferId] = [];
        if (state.active === conversation) renderMessages();
        else {
          markUnread(conversation);
          toast(record.name + ' sent you ' + (record.file.fileName || 'a file'));
        }

        browserStartFile(transferId, record.file.fileName, record.file.size).then(function (filePath) {
          record.file.path = filePath;
          persistRecord(record);
          var queued = state.incomingQueue[transferId] || [];
          state.incomingQueue[transferId] = [];
          queued.forEach(function (queuedMessage) { applyFileMessage(queuedMessage, record); });
        }).catch(function (error) {
          record.file.status = 'failed';
          persistRecord(record);
          toast('Incoming file failed: ' + (error && error.message ? error.message : String(error)));
        });
        return;
      }

      var transferId = typeof message.transferId === 'string' ? message.transferId : '';
      if (!transferId) return;
      var record = findFileRecord(transferId);
      if (!record || !record.file || record.file.status === 'done' || record.file.status === 'failed') return;

      if (!record.file.path) {
        if (!state.incomingQueue[transferId]) state.incomingQueue[transferId] = [];
        state.incomingQueue[transferId].push(message);
        return;
      }

      applyFileMessage(message, record);
    });

    room.onUserJoin(function () { renderMembers(); updateStatus(); broadcastChannelMeta(true); }, { replay: true });
    room.onUserLeave(function () { renderMembers(); updateStatus(); });
    room.onPeerJoin(function (peerId) { renderMembers(); updateStatus(); if (state.voice.joined) sendVoiceState(peerId); }, { replay: true });
    room.onPeerLeave(function (peerId) { renderMembers(); updateStatus(); removeRemoteVoiceUser(voiceUserId(peerId)); renderVoicePanel(); });
    room.onError(function (error) {
      var code = error && error.code ? error.code + ': ' : '';
      toast('Connection issue — ' + code + (error && error.message ? error.message : 'unknown error'));
      updateStatus();
    });

    await room.ready;
    state.self = await room.getSelf();
    account.userId = state.self.userId;
    saveStore();
    state.relationships = loadRelationships();
    migrateAcceptedFromHistory();
    broadcastChannelMeta(true);
    setVoiceError('');

    applyTitles();
    $('self-name').textContent = account.name;
    $('self-avatar').innerHTML = account.avatar ? '<img src="' + account.avatar + '" alt="">' : escapeHtml(account.icon);
    $('self-avatar').style.setProperty('--avatar-color', account.color);
    $('self-id').textContent = state.self.userId.slice(0, 12) + '…';

    $('setup').hidden = true;
    $('chat').hidden = false;
    openConversation(ROOM_CONVERSATION);
    updateStatus();
    renderVoicePanel();
    $('message-input').focus();
  }

  async function leaveRoom(options) {
    if (!state.room) return;
    var leavingAccountId = state.account ? state.account.id : null;
    var preserveTemporary = !!(options && options.preserveTemporary);
    var room = state.room;
    state.room = null;
    state.profileState = null;
    state.chatAction = null;
    state.fileAction = null;
    state.voiceAction = null;
    state.pendingFiles = [];
    state.self = null;
    state.replyTo = null;
    renderReplyBar();
    leaveVoice(true);
    try { await room.leave(); } catch (e) {}

    var deleted = false;
    if (!preserveTemporary && leavingAccountId) deleted = deleteTemporaryAccount(leavingAccountId, false);

    $('chat').hidden = true;
    $('setup').hidden = false;
    $('message-input').value = '';
    showAccountList();
    updateAdminControls();
    if (deleted) toast('Temporary account deleted after leaving the room.');
  }

  function updateStatus() {
    if (!state.room) {
      $('connection-status').textContent = 'Offline';
      $('connection-status').className = 'status offline';
      renderVoicePanel();
      return;
    }
    var peers = Object.keys(state.room.getPeers()).length;
    $('connection-status').textContent = peers > 0
      ? peers + (peers === 1 ? ' peer online' : ' peers online')
      : 'Waiting for peers…';
    $('connection-status').className = 'status ' + (peers > 0 ? 'online' : 'offline');
  }

  function voiceUserId(peerId) {
    if (!state.room) return peerId;
    try { if (state.room.getPeerUserId) return state.room.getPeerUserId(peerId) || peerId; } catch (e) {}
    return peerId;
  }

  function setVoiceError(message) {
    state.voice.error = message || '';
    var el = $('voice-error');
    if (!el) return;
    el.textContent = state.voice.error;
    el.hidden = !state.voice.error;
  }

  function voiceConstraints() {
    var nr = !!state.voice.noiseSuppression;
    return { audio: { echoCancellation: true, noiseSuppression: nr, autoGainControl: true }, video: false };
  }

  function updateVoiceButton(button, active, label) {
    if (!button) return;
    button.classList.toggle('active', !!active);
    button.setAttribute('aria-pressed', active ? 'true' : 'false');
    button.textContent = label;
  }

  function renderVoicePanel() {
    var status = $('voice-status');
    var join = $('voice-join');
    var controls = $('voice-connected-controls');
    var members = $('voice-members');
    if (!status || !join || !controls || !members) return;

    if (!state.room) {
      status.textContent = state.voice.joined ? (state.voice.deafened ? 'Deafened' : state.voice.muted ? 'Muted' : 'Connected') : 'Offline';
      join.hidden = !!state.voice.joined;
      join.disabled = !state.voice.joined;
      join.textContent = 'Join Voice';
      controls.hidden = !state.voice.joined;
      if (!state.voice.joined) { members.innerHTML = '<div class="empty-list-note">Join the room to use voice.</div>'; return; }
    }

    join.disabled = !!state.voice.joining;
    join.hidden = !!state.voice.joined;
    join.textContent = state.voice.joining ? 'Joining…' : 'Join Voice';
    controls.hidden = !state.voice.joined;
    status.textContent = state.voice.joined ? (state.voice.deafened ? 'Deafened' : state.voice.muted ? 'Muted' : 'Connected') : 'Not connected';

    updateVoiceButton($('voice-mute'), state.voice.muted, state.voice.muted ? 'Unmute' : 'Mute');
    updateVoiceButton($('voice-deafen'), state.voice.deafened, state.voice.deafened ? 'Undeafen' : 'Deafen');
    updateVoiceButton($('voice-noise'), state.voice.noiseSuppression, 'Noise');
    $('voice-noise').title = state.voice.noiseSuppression ? 'Browser noise suppression on' : 'Browser noise suppression off';

    var ids = [];
    if (state.voice.joined && state.self) ids.push(state.self.userId);
    Object.keys(state.voice.peerState).forEach(function (id) {
      if (ids.indexOf(id) === -1 && state.voice.peerState[id] && state.voice.peerState[id].joined) ids.push(id);
    });
    Object.keys(state.voice.remoteStreams).forEach(function (id) { if (ids.indexOf(id) === -1) ids.push(id); });

    members.innerHTML = '';
    if (!ids.length) {
      members.innerHTML = '<div class="empty-list-note">' + (state.voice.joined ? 'You are in voice. Others can join from their app.' : 'No one is in voice.') + '</div>';
      return;
    }

    ids.forEach(function (id) {
      var profile = profileFor(id);
      var ps = state.voice.peerState[id] || {};
      var isSelf = state.self && id === state.self.userId;
      var muted = isSelf ? state.voice.muted : !!ps.muted;
      var deafened = isSelf ? state.voice.deafened : !!ps.deafened;
      var speaking = !!state.voice.speaking[id] && !muted;
      var tags = [];
      if (muted) tags.push('Muted');
      if (deafened) tags.push('Deafened');
      if (!tags.length) tags.push(speaking ? 'Speaking' : 'Connected');
      var row = document.createElement('div');
      row.className = 'voice-member' + (speaking ? ' speaking' : '');
      row.innerHTML = avatarHtml(profile, 'small') +
        '<span class="voice-member-meta"><strong>' + escapeHtml(profile.name || 'Member') + '</strong>' +
        '<small>' + escapeHtml(tags.join(' · ')) + '</small></span>';
      members.appendChild(row);
    });
  }

  function sendVoiceState(targetPeer) {
    if (!state.voiceAction || !state.self) return Promise.resolve();
    var payload = { kind: 'voice-state', joined: !!state.voice.joined, muted: !!state.voice.muted, deafened: !!state.voice.deafened, speaking: !!state.voice.speaking[state.self.userId] };
    if (targetPeer) return state.voiceAction.send(payload, { target: targetPeer }).catch(function () {});
    return state.voiceAction.send(payload).catch(function () {});
  }

  function setRemoteAudioEnabled(enabled) {
    var root = $('voice-audio-root');
    if (!root) return;
    Array.prototype.forEach.call(root.querySelectorAll('audio'), function (audio) {
      audio.muted = !enabled;
      audio.volume = enabled ? 1 : 0;
      if (enabled) audio.play().catch(function () {});
    });
  }

  function attachRemoteVoiceStream(peerId, stream) {
    if (!peerId || !stream) return;
    var userId = voiceUserId(peerId);
    state.voice.remoteStreams[userId] = stream;
    var root = $('voice-audio-root');
    if (!root) return;
    var audio = state.voice.audioEls[userId];
    if (!audio) {
      audio = document.createElement('audio');
      audio.autoplay = true;
      audio.playsInline = true;
      audio.dataset.voiceUser = userId;
      root.appendChild(audio);
      state.voice.audioEls[userId] = audio;
    }
    if (audio.srcObject !== stream) audio.srcObject = stream;
    audio.muted = !!state.voice.deafened;
    audio.volume = state.voice.deafened ? 0 : 1;
    audio.play().catch(function () {});
    renderVoicePanel();
  }

  function removeRemoteVoiceUser(userId) {
    if (!userId) return;
    delete state.voice.remoteStreams[userId];
    delete state.voice.peerState[userId];
    delete state.voice.speaking[userId];
    var audio = state.voice.audioEls[userId];
    if (audio) {
      try { audio.pause(); } catch (e) {}
      audio.srcObject = null;
      if (audio.parentNode) audio.parentNode.removeChild(audio);
      delete state.voice.audioEls[userId];
    }
  }

  function stopVoiceMeter() {
    if (state.voice.speakingTimer) { clearInterval(state.voice.speakingTimer); state.voice.speakingTimer = null; }
    if (state.voice.audioCtx) { try { state.voice.audioCtx.close(); } catch (e) {} }
    state.voice.audioCtx = null;
    state.voice.analyser = null;
    state.voice.analyserData = null;
    if (state.self) state.voice.speaking[state.self.userId] = false;
  }

  function startVoiceMeter(stream) {
    stopVoiceMeter();
    var Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx || !stream) return;
    try {
      var ctx = new Ctx();
      var source = ctx.createMediaStreamSource(stream);
      var analyser = ctx.createAnalyser();
      analyser.fftSize = 512;
      analyser.smoothingTimeConstant = 0.8;
      source.connect(analyser);
      state.voice.audioCtx = ctx;
      state.voice.analyser = analyser;
      state.voice.analyserData = new Uint8Array(analyser.frequencyBinCount);
      var lastSpeaking = false;
      state.voice.speakingTimer = setInterval(function () {
        if (!state.voice.joined || !state.voice.analyser || !state.self) return;
        if (state.voice.audioCtx && state.voice.audioCtx.state === 'suspended') state.voice.audioCtx.resume().catch(function () {});
        state.voice.analyser.getByteTimeDomainData(state.voice.analyserData);
        var sum = 0;
        for (var i = 0; i < state.voice.analyserData.length; i++) { var d = (state.voice.analyserData[i] - 128) / 128; sum += d * d; }
        var rms = Math.sqrt(sum / state.voice.analyserData.length);
        var speaking = !state.voice.muted && rms > 0.02;
        state.voice.speaking[state.self.userId] = speaking;
        if (speaking !== lastSpeaking) { lastSpeaking = speaking; sendVoiceState(); renderVoicePanel(); }
      }, 250);
    } catch (e) {}
  }

  async function joinVoice() {
    if (!state.room || !state.self) { toast('Join the room before using voice.'); return; }
    if (state.voice.joined || state.voice.joining) return;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { setVoiceError('Voice is not supported in this browser.'); return; }
    state.voice.joining = true;
    setVoiceError('');
    renderVoicePanel();
    try {
      var stream = await navigator.mediaDevices.getUserMedia(voiceConstraints());
      state.voice.localStream = stream;
      state.voice.joined = true;
      state.voice.joining = false;
      stream.getAudioTracks().forEach(function (track) { track.enabled = !state.voice.muted; });
      if (typeof state.room.addStream === 'function') state.room.addStream(stream);
      else stream.getTracks().forEach(function (track) { if (state.room.addTrack) state.room.addTrack(track, stream); });
      startVoiceMeter(stream);
      sendVoiceState();
      renderVoicePanel();
      toast('Joined voice. You can mute, deafen, or leave anytime.');
    } catch (error) {
      state.voice.joining = false;
      state.voice.joined = false;
      if (state.voice.localStream) { state.voice.localStream.getTracks().forEach(function (t) { t.stop(); }); state.voice.localStream = null; }
      setVoiceError('Could not access microphone: ' + (error && error.message ? error.message : String(error)));
      renderVoicePanel();
    }
  }

  function leaveVoice(silent) {
    if (!state.voice.joined && !state.voice.joining && !state.voice.localStream) return;
    if (state.self) state.voice.speaking[state.self.userId] = false;
    state.voice.joined = false;
    state.voice.joining = false;
    sendVoiceState();
    stopVoiceMeter();
    if (state.room && state.voice.localStream) {
      try {
        if (typeof state.room.removeStream === 'function') state.room.removeStream(state.voice.localStream);
        else if (typeof state.room.removeTrack === 'function') state.voice.localStream.getTracks().forEach(function (track) { state.room.removeTrack(track, state.voice.localStream); });
      } catch (e) {}
    }
    if (state.voice.localStream) { state.voice.localStream.getTracks().forEach(function (track) { track.stop(); }); state.voice.localStream = null; }
    Object.keys(state.voice.remoteStreams).forEach(removeRemoteVoiceUser);
    setRemoteAudioEnabled(true);
    renderVoicePanel();
    if (!silent) toast('Left voice.');
  }

  function toggleVoiceMute() {
    if (!state.voice.joined) return;
    state.voice.muted = !state.voice.muted;
    if (state.voice.localStream) state.voice.localStream.getAudioTracks().forEach(function (track) { track.enabled = !state.voice.muted; });
    if (state.voice.muted && state.self) state.voice.speaking[state.self.userId] = false;
    sendVoiceState();
    renderVoicePanel();
  }

  function toggleVoiceDeafen() {
    if (!state.voice.joined) return;
    state.voice.deafened = !state.voice.deafened;
    setRemoteAudioEnabled(!state.voice.deafened);
    sendVoiceState();
    renderVoicePanel();
  }

  async function toggleVoiceNoiseSuppression() {
    state.voice.noiseSuppression = !state.voice.noiseSuppression;
    if (state.voice.joined && state.voice.localStream) {
      var audioTrack = state.voice.localStream.getAudioTracks()[0];
      if (audioTrack && audioTrack.applyConstraints) {
        try {
          await audioTrack.applyConstraints({ echoCancellation: true, noiseSuppression: state.voice.noiseSuppression, autoGainControl: true });
        } catch (e) {
          try {
            var newStream = await navigator.mediaDevices.getUserMedia(voiceConstraints());
            var newTrack = newStream.getAudioTracks()[0];
            var oldTrack = state.voice.localStream.getAudioTracks()[0];
            if (newTrack) {
              newTrack.enabled = !state.voice.muted;
              if (state.room && typeof state.room.replaceTrack === 'function' && oldTrack) {
                await state.room.replaceTrack(oldTrack, newTrack, state.voice.localStream);
                state.voice.localStream.removeTrack(oldTrack);
                state.voice.localStream.addTrack(newTrack);
              } else if (state.room) {
                if (typeof state.room.removeStream === 'function') state.room.removeStream(state.voice.localStream);
                state.voice.localStream = newStream;
                if (typeof state.room.addStream === 'function') state.room.addStream(state.voice.localStream);
              } else {
                state.voice.localStream = newStream;
              }
              if (oldTrack) oldTrack.stop();
              startVoiceMeter(state.voice.localStream);
            }
          } catch (err) {
            setVoiceError('Could not change noise suppression: ' + (err && err.message ? err.message : String(err)));
          }
        }
      }
    }
    renderVoicePanel();
  }

  function handleVoiceAction(message, peerId) {
    if (!message || typeof message !== 'object') return;
    var userId = voiceUserId(peerId);
    if (!userId || (state.self && userId === state.self.userId)) return;
    if (message.kind === 'voice-state') {
      if (message.joined) {
        state.voice.peerState[userId] = { joined: true, muted: !!message.muted, deafened: !!message.deafened };
        state.voice.speaking[userId] = !!message.speaking && !message.muted;
      } else {
        removeRemoteVoiceUser(userId);
      }
      renderVoicePanel();
    }
  }

  function profileFromHistory(userId) {
    var keys = Object.keys(state.history);
    for (var i = keys.length - 1; i >= 0; i--) {
      var list = state.history[keys[i]] || [];
      for (var j = list.length - 1; j >= 0; j--) {
        var message = list[j];
        if (message && message.from === userId) {
          return {
            name: message.name || 'Member ' + String(userId || '').slice(0, 6),
            icon: message.icon || '👤',
            color: safeColor(message.color),
            avatar: message.avatar || ''
          };
        }
      }
    }
    return null;
  }

  function profileFor(userId) {
    if (state.self && userId === state.self.userId) {
      return state.account || { name: 'You', icon: '💬', color: '#23a55a', avatar: '' };
    }
    if (state.profileState) {
      var all = state.profileState.getAll();
      if (all[userId]) return normalizeProfile(all[userId]);
    }
    var relationshipProfile = profileFromRelationship(userId);
    if (relationshipProfile) return relationshipProfile;
    return profileFromHistory(userId) || { name: 'Member ' + String(userId || '').slice(0, 6), icon: '👤', color: '#747f8d', avatar: '' };
  }

  function knownOfflineUsers() {
    var online = {};
    if (state.room && state.room.getUsers) {
      var users = state.room.getUsers() || {};
      Object.keys(users).forEach(function (id) { online[id] = true; });
    }
    if (state.self) online[state.self.userId] = true;

    var found = {};
    function consider(message) {
      if (!message || !message.from || online[message.from] || found[message.from] || isCypherusName(message.name)) return;
      found[message.from] = {
        id: message.from,
        name: message.name || profileFor(message.from).name,
        icon: message.icon || '👤',
        color: safeColor(message.color),
        avatar: message.avatar || ''
      };
    }

    var prefix = 'gcchat.v1.history.' + state.roomId + '.';
    for (var i = 0; i < localStorage.length; i++) {
      var key = localStorage.key(i);
      if (!key || key.indexOf(prefix) !== 0) continue;
      try {
        var list = JSON.parse(localStorage.getItem(key) || '[]');
        if (Array.isArray(list)) list.forEach(consider);
      } catch (e) {}
    }
    Object.keys(state.history).forEach(function (conversation) {
      (state.history[conversation] || []).forEach(consider);
    });
    return Object.keys(found).map(function (id) { return found[id]; });
  }

  function renderMembers() {
    if (!state.room || !state.self) return;

    var list = $('member-list');
    list.innerHTML = '';
    var users = state.room.getUsers();
    var onlineIds = [state.self.userId].concat(Object.keys(users));
    var offlineIds = knownOfflineUsers().map(function (user) { return user.id; }).filter(function (id) {
      return onlineIds.indexOf(id) === -1;
    });
    var ids = onlineIds.concat(offlineIds);

    ids.sort(function (a, b) {
      if (a === state.self.userId) return -1;
      if (b === state.self.userId) return 1;
      var aOffline = offlineIds.indexOf(a) !== -1;
      var bOffline = offlineIds.indexOf(b) !== -1;
      if (aOffline !== bOffline) return aOffline ? 1 : -1;
      return String(profileFor(a).name).localeCompare(String(profileFor(b).name));
    });

    ids.forEach(function (id) {
      var profile = profileFor(id);
      var unread = state.unread[id] || 0;
      var isOffline = offlineIds.indexOf(id) !== -1;
      var status = isOffline ? 'Offline' : (id === state.self.userId ? (isAdminAccount(state.account) ? 'You · Admin' : 'You') : 'Online');
      var li = document.createElement('li');
      li.innerHTML =
        '<button class="member' + (isOffline ? ' offline' : '') + (state.active === id ? ' active' : '') + '" type="button" data-user="' + escapeHtml(id) + '">' +
          avatarHtml(profile, 'small') +
          '<span class="member-meta"><strong>' + escapeHtml(profile.name || 'Guest') + '</strong>' +
          '<small>' + status + '</small></span>' +
          (unread ? '<span class="unread-badge">' + unread + '</span>' : '') +
        '</button>';
      list.appendChild(li);
    });

    $('member-count').textContent = String(ids.length);

    var roomUnread = state.unread[ROOM_CONVERSATION] || 0;
    var badge = $('room-unread');
    if (roomUnread) {
      badge.textContent = String(roomUnread);
      badge.hidden = false;
    } else {
      badge.hidden = true;
    }
    $('room-channel').classList.toggle('active', state.active === ROOM_CONVERSATION);
    renderSidebar();
    if (state.devMode) renderAdminAccounts();
  }

  function lastMessagePreview(userId) {
    var list = getHistory(userId);
    var last = list[list.length - 1];
    if (!last) return 'No messages yet';
    if (last.kind === 'file') return '📎 ' + ((last.file && last.file.fileName) || 'Attachment');
    return String(last.text || '').replace(/\s+/g, ' ').trim().slice(0, 80) || 'Attachment';
  }

  function renderDmList() {
    var list = $('dm-list');
    if (!list) return;
    if (!state.self) { list.innerHTML = ''; return; }
    var ids = {};
    Object.keys(state.relationships.accepted).forEach(function (id) { ids[id] = true; });
    Object.keys(state.history).forEach(function (id) { if (isDmConversation(id)) ids[id] = true; });
    Object.keys(state.unread).forEach(function (id) { if (isDmConversation(id)) ids[id] = true; });
    var idList = Object.keys(ids).filter(function (id) {
      return id && id !== state.self.userId && !isBlocked(id);
    });
    idList.sort(function (a, b) {
      var aList = getHistory(a);
      var bList = getHistory(b);
      var aTs = aList.length ? Number(aList[aList.length - 1].ts) || 0 : 0;
      var bTs = bList.length ? Number(bList[bList.length - 1].ts) || 0 : 0;
      return bTs - aTs;
    });

    list.innerHTML = '';
    if (!idList.length) {
      list.innerHTML = '<div class="empty-list-note">No direct messages yet. Tap + to message someone.</div>';
      return;
    }
    idList.forEach(function (id) {
      var profile = profileFor(id);
      var unread = state.unread[id] || 0;
      var row = document.createElement('button');
      row.type = 'button';
      row.className = 'dm-row' + (state.active === id ? ' active' : '');
      row.dataset.user = id;
      row.innerHTML =
        avatarHtml(profile, 'small') +
        '<span class="dm-meta"><strong>' + escapeHtml(profile.name || 'Member') + '</strong>' +
        '<small>' + escapeHtml(lastMessagePreview(id)) + '</small></span>' +
        (unread ? '<span class="unread-badge">' + escapeHtml(String(unread)) + '</span>' : '');
      list.appendChild(row);
    });
  }

  function renderRequests() {
    var list = $('request-list');
    if (!list) return;
    var ids = Object.keys(state.relationships.requests).sort(function (a, b) {
      return (Number(state.relationships.requests[b].ts) || 0) - (Number(state.relationships.requests[a].ts) || 0);
    });
    var incoming = ids.filter(function (id) { return state.relationships.requests[id].direction === 'incoming'; });
    var count = incoming.length;
    var countNode = $('request-count');
    if (countNode) countNode.textContent = String(count);
    var badge = $('mobile-request-badge');
    if (badge) {
      badge.textContent = String(count);
      badge.hidden = count === 0;
    }

    list.innerHTML = '';
    if (!ids.length) {
      list.innerHTML = '<div class="empty-list-note">No message requests. New people will show up here first.</div>';
      return;
    }
    ids.forEach(function (id) {
      var request = state.relationships.requests[id];
      var live = state.profileState && state.profileState.getAll ? state.profileState.getAll()[id] : null;
      var profile = live ? normalizeProfile(live) : normalizeProfile(request);
      var row = document.createElement('div');
      row.className = 'request-row';
      row.innerHTML =
        avatarHtml(profile, 'small') +
        '<span class="request-meta"><strong>' + escapeHtml(profile.name || 'Member') + '</strong>' +
        '<small>' + (request.direction === 'incoming'
          ? escapeHtml(request.text || 'Wants to chat')
          : 'Waiting to accept · ' + escapeHtml(request.text || 'Message sent')) + '</small></span>' +
        '<span class="request-actions">' +
        (request.direction === 'incoming'
          ? '<button type="button" data-request-id="' + escapeHtml(id) + '" data-request-action="accept">Accept</button>' +
            '<button type="button" data-request-id="' + escapeHtml(id) + '" data-request-action="ignore">Ignore</button>' +
            '<button type="button" data-request-id="' + escapeHtml(id) + '" data-request-action="block">Block</button>'
          : '<button type="button" data-request-id="' + escapeHtml(id) + '" data-request-action="cancel">Cancel</button>') +
        '</span>';
      list.appendChild(row);
    });
  }

  function setMobileTab(tab) {
    state.mobileTab = tab || 'chats';
    var chat = $('chat');
    if (chat) chat.dataset.mobileTab = state.mobileTab;
    Array.prototype.forEach.call(document.querySelectorAll('#mobile-tabs [data-mobile-tab]'), function (button) {
      button.classList.toggle('active', button.dataset.mobileTab === state.mobileTab);
    });
  }

  function openDmPicker() {
    if (!state.room || !state.self) { toast('Join the room before starting a direct message.'); return; }
    $('dm-search').value = '';
    renderDmPicker('');
    $('dm-modal').hidden = false;
    $('dm-search').focus();
  }

  function renderDmPicker(query) {
    var list = $('dm-picker-list');
    if (!list) return;
    var needle = String(query || '').trim().toLowerCase();
    var ids = {};
    var users = state.room && state.room.getUsers ? state.room.getUsers() : {};
    Object.keys(users).forEach(function (id) { ids[id] = true; });
    knownOfflineUsers().forEach(function (user) { ids[user.id] = true; });
    Object.keys(state.relationships.accepted).forEach(function (id) { ids[id] = true; });
    var idList = Object.keys(ids).filter(function (id) {
      if (!id || id === state.self.userId || isBlocked(id)) return false;
      if (!needle) return true;
      return String(profileFor(id).name || '').toLowerCase().indexOf(needle) !== -1 || id.toLowerCase().indexOf(needle) !== -1;
    });
    idList.sort(function (a, b) {
      return String(profileFor(a).name || '').localeCompare(String(profileFor(b).name || ''));
    });

    list.innerHTML = '';
    if (!idList.length) {
      list.innerHTML = '<div class="empty-list-note">No people found yet. They will appear when they join the room.</div>';
      return;
    }
    idList.forEach(function (id) {
      var profile = profileFor(id);
      var online = !!users[id];
      var button = document.createElement('button');
      button.type = 'button';
      button.className = 'dm-picker-row';
      button.dataset.user = id;
      button.innerHTML =
        avatarHtml(profile, 'small') +
        '<span class="member-meta"><strong>' + escapeHtml(profile.name || 'Member') + '</strong>' +
        '<small>' + (online ? 'Online · send a message request' : 'Offline · they can accept later') + '</small></span>';
      list.appendChild(button);
    });
  }

  function renderSidebar() {
    var list = $('channel-list');
    if (!list) return;
    applyGroupSettings();
    list.innerHTML = '';
    channelList().forEach(function (category) {
      var block = document.createElement('div');
      block.className = 'category-block';
      var label = document.createElement('div');
      label.className = 'category-label';
      label.textContent = category.name || 'Category';
      block.appendChild(label);
      (category.channels || []).forEach(function (channel) {
        var key = channelConversation(channel.id);
        var unread = state.unread[key] || 0;
        var button = document.createElement('button');
        button.type = 'button';
        button.className = 'channel' + (state.active === key ? ' active' : '');
        button.dataset.channel = channel.id;
        button.innerHTML =
          '<span class="hash">#</span>' +
          '<span class="channel-name">' + escapeHtml(channel.name || 'channel') + '</span>' +
          '<span class="unread-badge"' + (unread ? '' : ' hidden') + '>' + (unread ? escapeHtml(String(unread)) : '') + '</span>';
        block.appendChild(button);
      });
      list.appendChild(block);
    });
    renderDmList();
    renderRequests();
  }

  function fileIconHtml(mime, name) {
    var value = String(mime || '') + ' ' + String(name || '');
    var emoji = '📄';
    if (/^image\//.test(String(mime || ''))) emoji = '🖼️';
    else if (/\.gif$/i.test(String(name || ''))) emoji = '🎞️';
    else if (/\.(zip|rar|7z|tar|gz)$/i.test(String(name || ''))) emoji = '🗜️';
    else if (/\.(mp4|mkv|mov|webm|avi)$/i.test(String(name || ''))) emoji = '🎬';
    else if (/\.(mp3|wav|ogg|flac|m4a)$/i.test(String(name || ''))) emoji = '🎵';
    else if (/\.pdf$/i.test(String(name || ''))) emoji = '📕';
    return '<span class="file-icon">' + emoji + '</span>';
  }

  function fileCardHtml(message) {
    var file = message.file || {};
    var status = file.status || 'done';
    var progress = status === 'done' ? 1 : Number(file.progress) || 0;
    var percent = Math.max(0, Math.min(100, Math.round(progress * 100)));
    var detail = status === 'done' ? formatBytes(file.size) : status === 'failed' ? 'Failed' : 'Transferring… ' + percent + '%';
    var visual = typeof file.preview === 'string' && /^data:image\//.test(file.preview)
      ? '<img class="file-preview" src="' + file.preview + '" alt="">'
      : fileIconHtml(file.mime, file.fileName);
    var openButton = status === 'done' && file.path && state.fileUrls[file.path]
      ? '<button class="file-open" type="button" data-file-token="' + escapeHtml(file.path) + '">Open</button>'
      : '';
    return '' +
      '<div class="file-card">' +
        visual +
        '<div class="file-info"><strong>' + escapeHtml(file.fileName || 'file') + '</strong><small>' + escapeHtml(detail) + '</small></div>' +
        openButton +
        '<div class="file-progress"><span style="width:' + percent + '%"></span></div>' +
      '</div>';
  }

  function replyPreview(reply) {
    if (!reply) return '';
    var text = typeof reply.text === 'string' ? reply.text.replace(/\s+/g, ' ').trim() : '';
    return text.slice(0, 160);
  }

  function parseReplyTo(value) {
    if (!value || typeof value !== 'object') return null;
    var id = typeof value.id === 'string' ? value.id.slice(0, 120) : '';
    var from = typeof value.from === 'string' ? value.from.slice(0, 160) : '';
    var name = typeof value.name === 'string' ? value.name.trim().slice(0, 32) : '';
    var text = replyPreview(value);
    if (!id && !text) return null;
    return { id: id, from: from, name: name || 'Member', text: text };
  }

  function replyPayload(reply) {
    if (!reply) return null;
    return {
      id: reply.id || '',
      from: reply.from || '',
      name: reply.name || 'Member',
      text: replyPreview(reply).slice(0, 160)
    };
  }

  function isReplyToMe(message, list) {
    if (!message.replyTo || !state.self) return false;
    var history = list || [];
    var target = null;
    for (var i = 0; i < history.length; i++) {
      if (history[i].id === message.replyTo.id) { target = history[i]; break; }
    }
    var author = target ? target.from : message.replyTo.from;
    return !!author && author === state.self.userId;
  }

  function renderReplyBar() {
    var bar = $('reply-bar');
    if (!bar) return;
    if (!state.replyTo) { bar.hidden = true; return; }
    $('reply-name').textContent = 'Replying to ' + (state.replyTo.name || 'Member');
    $('reply-text').textContent = replyPreview(state.replyTo) || 'Attachment';
    bar.hidden = false;
  }

  function setReplyTarget(id) {
    var history = getHistory(state.active);
    var target = null;
    for (var i = 0; i < history.length; i++) {
      if (history[i].id === id) { target = history[i]; break; }
    }
    if (!target) return;
    var preview = target.kind === 'file'
      ? '📎 ' + ((target.file && target.file.fileName) || 'Attachment')
      : String(target.text || '').replace(/\s+/g, ' ').trim();
    state.replyTo = {
      id: target.id,
      from: target.from,
      name: target.name || profileFor(target.from).name || 'Member',
      text: preview.slice(0, 160)
    };
    renderReplyBar();
    $('message-input').focus();
  }

  function messageHtml(message, list, index) {
    var mine = state.self && message.from === state.self.userId;
    var profile = profileFor(message.from);
    var textHtml = message.text ? '<div class="msg-text">' + formatText(message.text) + '</div>' : '';
    var content = message.kind === 'file' ? fileCardHtml(message) + textHtml : '<div class="msg-text">' + formatText(message.text) + '</div>';
    var replyTo = message.replyTo;
    var replyHtml = replyTo
      ? '<div class="reply-context" data-reply-jump="' + escapeHtml(replyTo.id || '') + '">' +
          '<span class="reply-arrow" aria-hidden="true">↩</span>' +
          '<strong>' + escapeHtml(replyTo.name || 'Member') + '</strong>' +
          '<span>' + escapeHtml(replyPreview(replyTo) || 'Attachment') + '</span>' +
        '</div>'
      : '';
    var previous = index > 0 ? list[index - 1] : null;
    var currentTs = Number(message.ts) || 0;
    var previousTs = previous ? Number(previous.ts) || 0 : 0;
    var grouped = !!previous && !replyTo && !(previous && previous.replyTo) &&
      previous.from === message.from &&
      currentTs >= previousTs && (currentTs - previousTs) <= 5 * 60 * 1000;
    var actions =
      '<button class="msg-reply" type="button" data-reply-message="' + escapeHtml(message.id || '') + '" title="Reply" aria-label="Reply to ' + escapeHtml(message.name || profile.name) + '">↩</button>' +
      (canDeleteMessage(message)
        ? '<button class="msg-delete" type="button" data-delete-message="' + escapeHtml(message.id || '') + '" title="Delete message">×</button>'
        : '');
    var highlight = isReplyToMe(message, list) ? ' reply-highlight' : '';
    var avatar = grouped
      ? '<span class="msg-avatar-spacer" aria-hidden="true"></span>'
      : avatarHtml({ color: message.color || profile.color, icon: message.icon || profile.icon, avatar: message.avatar || profile.avatar }, 'small');
    var head = grouped
      ? ''
      : '<div class="msg-head"><strong>' + escapeHtml(message.name || profile.name) + '</strong>' +
        '<time>' + escapeHtml(formatTime(message.ts)) + '</time>' + actions + '</div>';
    var groupedActions = grouped ? '<div class="msg-actions">' + actions + '</div>' : '';
    return '' +
      '<div class="msg' + (mine ? ' mine' : '') + highlight + (grouped ? ' grouped' : '') + '" data-message-id="' + escapeHtml(message.id || '') + '">' +
        avatar +
        '<div class="msg-body">' +
          replyHtml + groupedActions + head +
          content +
        '</div>' +
      '</div>';
  }

  function renderMessages() {
    if (!state.room || !state.self) return;

    var isRoom = state.active === ROOM_CONVERSATION;
    var isChannel = isChannelConversation(state.active);
    var isDm = isDmConversation(state.active);
    var isGroup = isRoom || isChannel;
    var profile = isGroup ? null : profileFor(state.active);
    var isBlockedDm = isDm && isBlocked(state.active);
    var isPendingDm = isDm && !isBlockedDm && !isAccepted(state.active);
    $('conversation-title').textContent = chatTitle(state.active);
    $('conversation-subtitle').textContent = isChannel
      ? 'Channel chat · everyone in the room'
      : isRoom
        ? groupDescription()
        : isBlockedDm
          ? 'Blocked · messages are ignored'
          : isPendingDm
            ? 'Message request · they must accept before chatting'
            : 'Only you and ' + (profile ? profile.name : 'this member') + ' can see these messages';

    var input = $('message-input');
    var attach = $('attach-button');
    if (input) {
      input.disabled = !!isBlockedDm;
      input.placeholder = isBlockedDm
        ? 'This person is blocked.'
        : isPendingDm
          ? 'Send a message request…'
          : 'Write a message or attach files…';
    }
    if (attach) attach.disabled = !!isBlockedDm || isPendingDm;

    var messages = getHistory(state.active);
    var container = $('messages');
    if (!messages.length) {
      var title = isBlockedDm ? 'This person is blocked' : isPendingDm ? 'Send a message request' : (isGroup ? 'No messages yet' : 'No direct messages yet');
      var note = isBlockedDm
        ? 'Unblock them from Developer settings to chat again.'
        : isPendingDm
          ? 'Say hello. They will see your message in Message Requests and can accept it.'
          : isChannel ? 'Say hi to this channel.' : isRoom ? 'Say hi to the group.' : 'Send the first private message.';
      container.innerHTML = '<div class="empty-state"><div><strong>' + escapeHtml(title) + '</strong><span>' + escapeHtml(note) + '</span></div></div>';
    } else {
      container.innerHTML = messages.map(function (message, index) { return messageHtml(message, messages, index); }).join('');
      container.scrollTop = container.scrollHeight;
    }

    clearUnread(state.active);
    updateAdminControls();
    renderMembers();
  }

  function openConversation(conversation) {
    state.active = conversation;
    state.replyTo = null;
    renderReplyBar();
    renderMessages();
    setMobileTab('thread');
    $('message-input').focus();
  }

  var FILE_CHUNK_BYTES = 512 * 1024;

  function sendFileAction(payload, target) {
    if (!state.fileAction) return Promise.reject(new Error('File channel is not ready'));
    if (target) return state.fileAction.send(payload, { target: target });
    return state.fileAction.send(payload);
  }

  async function makeFilePreview(file) {
    if (!state.admin.previews) return '';
    if (!/^image\//.test(String(file.type || '')) || file.size > 20 * 1024 * 1024) return '';
    try {
      var source = await readFileAsDataURL(file);
      if (file.type === 'image/gif' && file.size <= 160000 && source.length <= 220000) return source;
      var image = await loadImage(source);
      var width = image.naturalWidth || image.width;
      var height = image.naturalHeight || image.height;
      var scale = Math.min(1, 320 / Math.max(width, height));
      var canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(width * scale));
      canvas.height = Math.max(1, Math.round(height * scale));
      canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
      return canvas.toDataURL('image/jpeg', 0.72);
    } catch (e) {
      return '';
    }
  }

  async function sendOneFile(file, caption, conversation, target, replyTo) {
    var transferId = randomId();
    var preview = await makeFilePreview(file);
    var channelId = conversationChannelId(conversation);
    var record = {
      id: randomId(),
      from: state.self.userId,
      to: target || null,
      name: state.account.name,
      icon: state.account.icon,
      color: state.account.color,
      avatar: state.account.avatar || '',
      text: caption || '',
      ts: Date.now(),
      kind: 'file',
      channel: channelId,
      replyTo: replyPayload(replyTo),
      file: {
        transferId: transferId,
        fileName: file.name || 'file',
        size: file.size || 0,
        mime: file.type || '',
        preview: preview,
        path: '',
        status: 'sending',
        received: 0,
        progress: 0
      }
    };

    addHistory(conversation, record);
    renderMessages();

    await sendFileAction({
      id: record.id,
      from: record.from,
      to: record.to,
      name: record.name,
      icon: record.icon,
      color: record.color,
      avatar: record.avatar,
      text: record.text,
      ts: record.ts,
      kind: 'file',
      channel: channelId,
      replyTo: replyPayload(replyTo),
      file: {
        transferId: transferId,
        fileName: record.file.fileName,
        size: record.file.size,
        mime: record.file.mime,
        preview: preview
      }
    }, target);

    var offset = 0;
    var lastPercent = -1;
    while (offset < record.file.size) {
      var end = Math.min(offset + FILE_CHUNK_BYTES, record.file.size);
      var buffer = await file.slice(offset, end).arrayBuffer();
      await sendFileAction({ transferId: transferId, offset: offset, data: new Uint8Array(buffer) }, target);
      offset = end;
      var percent = Math.floor((offset / record.file.size) * 50);
      if (percent !== lastPercent) {
        lastPercent = percent;
        record.file.progress = offset / record.file.size;
        persistRecord(record);
      }
    }

    await sendFileAction({ transferId: transferId, done: true }, target);
    record.file.status = 'done';
    record.file.progress = 1;
    persistRecord(record);
  }

  async function sendFiles(files, caption, replyTo) {
    if (!files.length || !state.room || !state.fileAction || !state.self || !state.account) return;
    var conversation = state.active;
    var target = (conversation === ROOM_CONVERSATION || isChannelConversation(conversation)) ? null : conversation;
    if (target && (isBlocked(target) || !isAccepted(target))) {
      toast('Files can only be sent in an accepted direct message.');
      return;
    }
    var remaining = caption || '';
    for (var i = 0; i < files.length; i++) {
      try {
        await sendOneFile(files[i], remaining, conversation, target, i === 0 ? replyTo : null);
      } catch (error) {
        toast('Could not send ' + (files[i].name || 'file') + ': ' + (error && error.message ? error.message : String(error)));
      }
      remaining = '';
    }
  }

  function renderAttachmentTray() {
    var tray = $('attachment-tray');
    if (!tray) return;
    tray.innerHTML = '';
    state.pendingFiles.forEach(function (file, index) {
      var chip = document.createElement('div');
      chip.className = 'attachment-chip';
      chip.innerHTML =
        '<span>📎</span><strong>' + escapeHtml(file.name || 'file') + '</strong>' +
        '<small>' + escapeHtml(formatBytes(file.size)) + '</small>' +
        '<button type="button" data-index="' + index + '" aria-label="Remove attachment">×</button>';
      tray.appendChild(chip);
    });
    tray.hidden = state.pendingFiles.length === 0;
  }

  async function sendMessage(event) {
    event.preventDefault();
    if (!state.room || !state.chatAction || !state.self || !state.account) return;

    var input = $('message-input');
    var text = input.value.trim();
    var files = state.pendingFiles.slice();
    if (!text && !files.length) return;

    var conversation = state.active;
    var channelId = conversationChannelId(conversation);
    var isChannel = !!channelId;
    var isDm = isDmConversation(conversation);
    if (isDm && isBlocked(conversation)) { toast('Unblock this person before messaging them.'); return; }
    var needsRequest = isDm && !isAccepted(conversation);
    if (needsRequest && files.length) {
      toast('Send a message request first. Files can be sent after they accept.');
      files = [];
      if (!text) return;
    }

    var replyTo = state.replyTo;
    input.value = '';
    state.pendingFiles = [];
    state.replyTo = null;
    renderAttachmentTray();
    renderReplyBar();

    if (text) {
      var record = {
        id: randomId(),
        from: state.self.userId,
        to: isDm ? conversation : null,
        name: state.account.name,
        icon: state.account.icon,
        color: state.account.color,
        avatar: state.account.avatar || '',
        text: text.slice(0, 4000),
        ts: Date.now(),
        kind: isDm ? 'dm' : (isChannel ? 'channel' : 'room'),
        channel: channelId,
        replyTo: replyPayload(replyTo)
      };

      if (needsRequest) {
        rememberRequest(conversation, record, 'outgoing');
        sendRequestAction(conversation, 'new', record);
        renderMessages();
        toast('Message request sent to ' + (profileFor(conversation).name || 'this member') + '.');
      } else {
        addHistory(conversation, record);
        renderMessages();

        var payload = {
          id: record.id,
          from: record.from,
          to: record.to,
          name: record.name,
          icon: record.icon,
          color: record.color,
          avatar: record.avatar,
          text: record.text,
          ts: record.ts,
          kind: record.kind,
          channel: channelId,
          replyTo: replyPayload(replyTo)
        };

        try {
          if (isDm) await state.chatAction.send(payload, { target: conversation });
          else await state.chatAction.send(payload);
        } catch (error) {
          toast('Message could not be delivered: ' + (error && error.message ? error.message : String(error)));
        }
      }
    }

    if (files.length) await sendFiles(files, text, text ? null : replyTo);
    input.focus();
  }

  function openPasswordModal(account, mode) {
    state.passwordAccountId = account.id;
    state.passwordMode = mode;
    var setting = mode === 'set';
    $('password-title').textContent = setting ? 'Set a password' : 'Account password';
    $('password-note').textContent = setting
      ? 'This saved account needs a password before it can be used.'
      : 'Enter the password for ' + account.name + ' to log in.';
    $('password-input-label').textContent = setting ? 'New password' : 'Password';
    $('password-confirm-field').hidden = !setting;
    $('password-input').value = '';
    $('password-confirm').value = '';
    $('password-modal').hidden = false;
    $('password-input').focus();
  }

  async function handlePasswordContinue() {
    var account = getAccount(state.passwordAccountId);
    if (!account) { $('password-modal').hidden = true; return; }
    var password = $('password-input').value;
    if (password.length < 4) { toast('Password must be at least 4 characters.'); return; }

    if (state.passwordMode === 'set') {
      if (password !== $('password-confirm').value) { toast('The passwords do not match.'); return; }
      await setAccountPassword(account, password);
      saveStore();
      toast('Password set. Joining room…');
    } else if (!(await checkAccountPassword(account, password))) {
      toast('Wrong password.');
      return;
    }

    $('password-modal').hidden = true;
    await autoJoin(account);
  }

  async function handleAccountFormSubmit(event) {
    event.preventDefault();
    var profile = readAccountForm();

    if (nameTaken(profile.name, state.editingAccountId)) {
      toast('That name is already used by another account on this PC.');
      return;
    }

    if (state.editingAccountId) {
      var account = getAccount(state.editingAccountId);
      if (account) {
        account.name = profile.name;
        account.icon = profile.icon;
        account.color = profile.color;
        account.avatar = profile.avatar || '';
        account.autoLogin = profile.autoLogin;
        if (profile.password) {
          if (profile.password.length < 4) { toast('Password must be at least 4 characters.'); return; }
          await setAccountPassword(account, profile.password);
        } else if (!account.passwordHash) {
          toast('This account needs a password. Enter one to keep using it.');
          return;
        }
        saveStore();
        toast('Account updated');
      }
      showAccountList();
      return;
    }

    if (profile.password.length < 4) {
      toast('Password must be at least 4 characters.');
      return;
    }

    var newAccount = {
      id: 'acc_' + randomId(),
      name: profile.name,
      icon: profile.icon,
      color: profile.color,
      key: '',
      userId: '',
      passwordHash: '',
      autoLogin: profile.autoLogin,
      temporary: true,
      avatar: profile.avatar || ''
    };
    await setAccountPassword(newAccount, profile.password);
    state.store.accounts.push(newAccount);
    state.store.activeId = newAccount.id;
    saveStore();
    showAccountList();
    await autoJoin(newAccount);
  }

  function handleAccountListClick(event) {
    var button = event.target.closest ? event.target.closest('[data-account-action]') : null;
    if (!button) return;
    var action = button.dataset.accountAction;
    var id = button.dataset.accountId;

    if (action === 'join') {
      var account = getAccount(id);
      if (!account) return;
      var currentId = state.account ? state.account.id : null;
      if (currentId && currentId !== id) deleteTemporaryAccount(currentId, false);
      autoJoin(account).catch(function (error) {
        toast('Could not switch account: ' + (error && error.message ? error.message : String(error)));
      });
      return;
    }

    if (action === 'edit') {
      showAccountForm(id);
      return;
    }
  }

  function renderAdminChannelList() {
    var list = $('admin-channel-list');
    var select = $('admin-channel-category');
    if (!list || !select) return;
    var previous = select.value;
    var categories = channelList();
    list.innerHTML = '';
    select.innerHTML = '';
    if (!categories.length) list.innerHTML = '<span class="admin-note">No categories yet.</span>';

    categories.forEach(function (category) {
      var option = document.createElement('option');
      option.value = category.id;
      option.textContent = category.name || 'Category';
      select.appendChild(option);

      var categoryRow = document.createElement('div');
      categoryRow.className = 'admin-account-row';
      categoryRow.innerHTML =
        '<strong>' + escapeHtml(category.name || 'Category') + '</strong>' +
        '<span>' + escapeHtml(String((category.channels || []).length) + ' channels') + '</span>' +
        '<button class="button danger small" type="button" data-admin-delete-category="' + escapeHtml(category.id) + '">Delete</button>';
      list.appendChild(categoryRow);

      (category.channels || []).forEach(function (channel) {
        var channelRow = document.createElement('div');
        channelRow.className = 'admin-account-row channel-admin-row-item';
        channelRow.innerHTML =
          '<strong>#' + escapeHtml(channel.name || 'channel') + '</strong>' +
          '<span>' + escapeHtml(category.name || 'Category') + '</span>' +
          '<button class="button danger small" type="button" data-admin-delete-channel="' + escapeHtml(channel.id) + '" data-category-id="' + escapeHtml(category.id) + '">Delete</button>';
        list.appendChild(channelRow);
      });
    });

    var restore = Array.prototype.slice.call(select.options).filter(function (item) { return item.value === previous; })[0];
    if (restore) select.value = previous;
  }

  function handleAddCategory() {
    if (!state.devMode) { toast('Unlock dev mode first.'); return; }
    var input = $('admin-category-name');
    var name = input.value.trim().slice(0, 40);
    if (!name) { toast('Type a category name.'); return; }
    var duplicate = channelList().some(function (category) {
      return String(category.name || '').toLowerCase() === name.toLowerCase();
    });
    if (duplicate) { toast('That category already exists.'); return; }
    channelList().push({ id: 'cat_' + randomId(), name: name, channels: [] });
    input.value = '';
    saveChannelMeta();
    toast('Category created: ' + name);
  }

  function handleAddChannel() {
    if (!state.devMode) { toast('Unlock dev mode first.'); return; }
    var categoryId = $('admin-channel-category').value;
    var category = channelList().filter(function (item) { return item.id === categoryId; })[0];
    if (!category) { toast('Create a category first.'); return; }
    var input = $('admin-channel-name');
    var name = input.value.trim().replace(/^#/, '').toLowerCase().slice(0, 40);
    if (!name) { toast('Type a channel name.'); return; }
    category.channels = category.channels || [];
    var duplicate = category.channels.some(function (channel) {
      return String(channel.name || '').toLowerCase() === name.toLowerCase();
    });
    if (duplicate) { toast('That channel already exists in this category.'); return; }
    category.channels.push({ id: 'chan_' + randomId(), name: name });
    input.value = '';
    saveChannelMeta();
    toast('Channel created: #' + name);
  }

  function handleAdminDeleteCategory(categoryId) {
    if (!state.devMode) { toast('Unlock dev mode first.'); return; }
    var categories = channelList();
    var index = -1;
    for (var i = 0; i < categories.length; i++) {
      if (categories[i].id === categoryId) { index = i; break; }
    }
    if (index < 0) return;
    var category = categories[index];
    if (!window.confirm('Delete category ' + (category.name || 'Category') + ' and its channels?')) return;
    (category.channels || []).forEach(function (channel) {
      var key = channelConversation(channel.id);
      delete state.unread[key];
      if (state.active === key) state.active = ROOM_CONVERSATION;
    });
    categories.splice(index, 1);
    saveChannelMeta();
    if (state.room && state.self) renderMessages();
    toast('Category deleted on this device.');
  }

  function handleAdminDeleteChannel(categoryId, channelId) {
    if (!state.devMode) { toast('Unlock dev mode first.'); return; }
    var category = channelList().filter(function (item) { return item.id === categoryId; })[0];
    if (!category || !Array.isArray(category.channels)) return;
    var index = -1;
    for (var i = 0; i < category.channels.length; i++) {
      if (category.channels[i].id === channelId) { index = i; break; }
    }
    if (index < 0) return;
    var channel = category.channels[index];
    if (!window.confirm('Delete channel #' + (channel.name || 'channel') + '?')) return;
    category.channels.splice(index, 1);
    var key = channelConversation(channel.id);
    delete state.unread[key];
    if (state.active === key) state.active = ROOM_CONVERSATION;
    saveChannelMeta();
    if (state.room && state.self) renderMessages();
    toast('Channel deleted on this device.');
  }

  function renderAdminAccounts() {
    var list = $('admin-account-list');
    var loginList = $('admin-login-list');
    var offlineList = $('admin-offline-list');
    var superOfflineList = $('admin-super-offline-list');
    if (list) list.innerHTML = '';
    if (loginList) loginList.innerHTML = '';
    if (offlineList) offlineList.innerHTML = '';
    if (superOfflineList) superOfflineList.innerHTML = '';

    var empty = '<span class="admin-note">No saved accounts.</span>';
    if (list) list.innerHTML = empty;
    if (loginList) loginList.innerHTML = empty;

    state.store.accounts.forEach(function (account) {
      var label = escapeHtml(account.name || 'Guest') + (isAdminAccount(account) ? ' · Admin' : '');
      var shortId = escapeHtml(String(account.id).replace('acc_', '').slice(0, 12));
      if (list) {
        var row = document.createElement('div');
        row.className = 'admin-account-row';
        row.innerHTML =
          '<strong>' + label + '</strong>' +
          '<span>' + shortId + '</span>' +
          '<span class="admin-view-only">View only</span>';
        list.appendChild(row);
      }
      if (loginList) {
        var loginRow = document.createElement('div');
        loginRow.className = 'admin-account-row';
        loginRow.innerHTML =
          '<strong>' + label + '</strong>' +
          '<span>' + shortId + '</span>' +
          '<span class="admin-account-actions">' +
            '<button class="button primary small" type="button" data-admin-login="' + escapeHtml(account.id) + '"' + (state.superMode ? '' : ' disabled') + '>' + (state.superMode ? 'Log in as ' + escapeHtml(account.name || 'Guest') : 'Locked') + '</button>' +
            '<button class="button danger small" type="button" data-admin-delete="' + escapeHtml(account.id) + '"' + (state.superMode ? '' : ' disabled') + '>' + (state.superMode ? 'Delete' : 'Locked') + '</button>' +
          '</span>';
        loginList.appendChild(loginRow);
      }
    });

    var offlineUsers = knownOfflineUsers();
    var emptyOffline = '<span class="admin-note">No offline accounts saved on this device.</span>';
    if (offlineList) offlineList.innerHTML = offlineUsers.length ? '' : emptyOffline;
    if (superOfflineList) superOfflineList.innerHTML = offlineUsers.length ? '' : emptyOffline;

    offlineUsers.forEach(function (user) {
      var name = escapeHtml(user.name || 'Member') + ' · Offline';
      var id = escapeHtml(String(user.id).slice(0, 12));
      if (offlineList) {
        var viewRow = document.createElement('div');
        viewRow.className = 'admin-account-row';
        viewRow.innerHTML =
          '<strong>' + name + '</strong>' +
          '<span>' + id + '</span>' +
          '<span class="admin-view-only">View only</span>';
        offlineList.appendChild(viewRow);
      }
      if (superOfflineList) {
        var deleteRow = document.createElement('div');
        deleteRow.className = 'admin-account-row';
        deleteRow.innerHTML =
          '<strong>' + name + '</strong>' +
          '<span>' + id + '</span>' +
          '<button class="button danger small" type="button" data-admin-delete-offline="' + escapeHtml(user.id) + '"' + (state.superMode ? '' : ' disabled') + '>' + (state.superMode ? 'Delete' : 'Locked') + '</button>';
        superOfflineList.appendChild(deleteRow);
      }
    });

    var blockedList = $('admin-blocked-list');
    if (blockedList) {
      blockedList.innerHTML = '';
      var blockedIds = Object.keys(state.relationships.blocked);
      if (!blockedIds.length) {
        blockedList.innerHTML = '<span class="admin-note">Nobody is blocked.</span>';
      } else {
        blockedIds.forEach(function (id) {
          var profile = normalizeProfile(state.relationships.blocked[id]);
          var row = document.createElement('div');
          row.className = 'admin-account-row';
          row.innerHTML =
            '<strong>' + escapeHtml(profile.name || 'Member') + '</strong>' +
            '<span>' + escapeHtml(id.slice(0, 12)) + '</span>' +
            '<button class="button ghost small" type="button" data-admin-unblock="' + escapeHtml(id) + '">Unblock</button>';
          blockedList.appendChild(row);
        });
      }
    }
  }

  function handleAdminLogin(id) {
    if (!state.superMode) { toast('Enter the super password first.'); return; }
    var account = getAccount(id);
    if (!account) return;
    var currentId = state.account ? state.account.id : null;
    if (currentId && currentId !== id) deleteTemporaryAccount(currentId, false);
    $('admin-modal').hidden = true;
    autoJoin(account).catch(function (error) {
      toast('Could not log in: ' + (error && error.message ? error.message : String(error)));
    });
    toast('Super access logged in as ' + account.name + ' without password.');
  }

  function handleAdminDeleteAccount(id) {
    if (!state.superMode) { toast('Enter the super password first.'); return; }
    var target = getAccount(id);
    if (!target) return;
    if (!window.confirm('Delete account "' + target.name + '" from this computer?')) return;
    state.store.accounts = state.store.accounts.filter(function (account) { return account.id !== id; });
    if (state.store.activeId === id) {
      state.store.activeId = state.store.accounts.length ? state.store.accounts[0].id : null;
    }
    saveStore();
    if (state.account && state.account.id === id) {
      state.account = null;
      leaveRoom().catch(function () {});
    }
    renderAdminAccounts();
    renderAccountList();
    toast('Account deleted');
  }

  function handleAdminDeleteOffline(userId) {
    if (!state.superMode) { toast('Enter the super password first.'); return; }
    if (!userId) return;
    var profile = profileFor(userId);
    if (!window.confirm('Delete saved messages for "' + (profile.name || 'this account') + '" from this device?')) return;
    Object.keys(state.history).forEach(function (conversation) {
      if (conversation === userId) {
        delete state.history[conversation];
        try { localStorage.removeItem(historyKey(conversation)); } catch (e) {}
        return;
      }
      var next = (state.history[conversation] || []).filter(function (message) {
        return !message || message.from !== userId;
      });
      state.history[conversation] = next;
      try { localStorage.setItem(historyKey(conversation), JSON.stringify(next)); } catch (e) {}
    });
    delete state.unread[userId];
    delete state.relationships.accepted[userId];
    delete state.relationships.blocked[userId];
    delete state.relationships.requests[userId];
    saveRelationships();
    if (state.active === userId) state.active = ROOM_CONVERSATION;
    renderAdminAccounts();
    renderMessages();
    toast('Offline account deleted from this device');
  }

  function deleteMessageById(id) {
    if (!id) return;
    var keys = Object.keys(state.history);
    keys.forEach(function (conversation) {
      var list = state.history[conversation];
      var next = list.filter(function (message) { return message.id !== id; });
      if (next.length !== list.length) {
        state.history[conversation] = next;
        try { localStorage.setItem(historyKey(conversation), JSON.stringify(next)); } catch (e) {}
      }
    });
    renderMessages();
    toast('Message deleted');
  }

  function clearAllHistory() {
    if (!window.confirm('Delete all saved chat and file history on this computer?')) return;
    for (var i = localStorage.length - 1; i >= 0; i--) {
      var key = localStorage.key(i);
      if (key && key.indexOf('gcchat.v1.history.') === 0) localStorage.removeItem(key);
    }
    state.history = {};
    renderMessages();
    toast('All chat history deleted');
  }

  function openAdmin() {
    $('admin-modal').hidden = false;
    if (state.devMode) {
      showAdminPanel();
      return;
    }
    $('admin-gate').hidden = false;
    $('admin-panel').hidden = true;
    var hasPin = !!state.admin.pin;
    $('admin-gate-note').textContent = 'Enter the developer PIN.';
    $('admin-pin-label').textContent = 'PIN';
    $('admin-confirm-field').hidden = true;
    $('admin-pin').value = '';
    $('admin-pin-confirm').value = '';
    $('admin-pin').focus();
  }

  function syncSuperGate() {
    var gate = $('super-gate');
    var status = $('super-status');
    var input = $('super-password');
    if (gate) gate.hidden = !!state.superMode;
    if (status) status.hidden = !state.superMode;
    if (input && state.superMode) input.value = '';
  }

  function showAdminPanel() {
    var settings = state.admin;
    $('admin-gate').hidden = true;
    $('admin-panel').hidden = false;
    $('admin-app-name').value = settings.appName || DEFAULT_ADMIN.appName;
    $('admin-room').value = settings.roomId || ROOM_ID;
    $('admin-password').value = settings.password || ROOM_PASSWORD;
    $('admin-room-title').value = titleBucket('roomTitles')[state.roomId] || '';
    $('admin-chat-title').value = titleBucket('chatTitles')[titleKey(ROOM_CONVERSATION)] || '';
    $('admin-group-icon').value = groupIcon();
    $('admin-group-description').value = groupDescription();
    $('admin-accent').value = safeColor(settings.accent);
    $('admin-bg').value = safeColor(settings.bg);
    $('admin-sidebar').value = safeColor(settings.sidebar);
    $('admin-panel-color').value = safeColor(settings.panel);
    $('admin-chunk').value = String(Number(settings.chunk) || 524288);
    $('admin-previews').checked = settings.previews !== false;
    $('admin-folder-name').textContent = browserDownloadDir
      ? 'Streaming incoming files to ' + browserDownloadDir.name
      : 'No folder chosen. Incoming files download normally.';
    syncSuperGate();
    renderAdminAccounts();
    renderAdminChannelList();
  }

  function handleAdminUnlock() {
    var pin = $('admin-pin').value.trim().toUpperCase();
    if (pin === SUPER_PASSWORD.toUpperCase()) {
      state.devMode = true;
      state.superMode = true;
      showAdminPanel();
      renderMessages();
      updateAdminControls();
      toast('Super access on - every saved account is available.');
      return;
    }
    if (pin !== ADMIN_PIN) {
      toast('That PIN is not correct.');
      return;
    }
    state.devMode = true;
    state.superMode = false;
    showAdminPanel();
    renderMessages();
    updateAdminControls();
    toast('Dev admin on — rename and message delete are available.');
  }

  function handleSuperUnlock() {
    var value = $('super-password').value.trim().toUpperCase();
    if (value !== SUPER_PASSWORD.toUpperCase()) {
      toast('That super password is not correct.');
      return;
    }
    state.superMode = true;
    syncSuperGate();
    renderAdminAccounts();
    toast('Super access on - every saved account is available.');
  }

  function collectAdminForm() {
    state.admin.appName = $('admin-app-name').value.trim() || DEFAULT_ADMIN.appName;
    var roomIdValue = $('admin-room').value.trim() || ROOM_ID;
    state.admin.roomId = roomIdValue;
    state.admin.password = $('admin-password').value;
    var roomTitleValue = $('admin-room-title').value.trim().slice(0, 60);
    var chatTitleValue = $('admin-chat-title').value.trim().slice(0, 60);
    var chatKey = roomIdValue + '|' + ROOM_CONVERSATION;
    if (roomTitleValue) titleBucket('roomTitles')[roomIdValue] = roomTitleValue;
    else delete titleBucket('roomTitles')[roomIdValue];
    if (chatTitleValue) titleBucket('chatTitles')[chatKey] = chatTitleValue;
    else delete titleBucket('chatTitles')[chatKey];
    state.admin.groupIcon = $('admin-group-icon').value.trim().slice(0, 8) || DEFAULT_ADMIN.groupIcon;
    state.admin.groupDescription = $('admin-group-description').value.trim().slice(0, 80) || DEFAULT_ADMIN.groupDescription;
    state.admin.accent = $('admin-accent').value;
    state.admin.bg = $('admin-bg').value;
    state.admin.sidebar = $('admin-sidebar').value;
    state.admin.panel = $('admin-panel-color').value;
    state.admin.chunk = Number($('admin-chunk').value) || 524288;
    state.admin.previews = !!$('admin-previews').checked;
  }

  async function handleAdminSave() {
    var previousRoom = state.roomId;
    var previousPassword = state.password;
    collectAdminForm();
    saveAdminSettings();
    applyAdminSettings();
    applyTitles();
    if (state.room && state.self) renderMessages();
    $('admin-modal').hidden = true;
    toast('Developer settings saved.');
    if (state.room && (previousRoom !== state.roomId || previousPassword !== state.password)) {
      try {
        await leaveRoom({ preserveTemporary: true });
        await startRoom(state.roomId, state.password, state.account);
        toast('Rejoined room ' + state.roomId);
      } catch (error) {
        toast('Rejoin failed: ' + (error && error.message ? error.message : String(error)));
      }
    }
  }

  async function handleAdminLogo(event) {
    var file = event.target.files && event.target.files[0];
    event.target.value = '';
    if (!file) return;
    if (!/^image\//.test(file.type)) { toast('Choose an image for the logo.'); return; }
    try {
      var source = await readFileAsDataURL(file);
      var image = await loadImage(source);
      var canvas = document.createElement('canvas');
      var side = Math.min(image.naturalWidth || image.width, image.naturalHeight || image.height);
      canvas.width = 128;
      canvas.height = 128;
      canvas.getContext('2d').drawImage(
        image,
        ((image.naturalWidth || image.width) - side) / 2,
        ((image.naturalHeight || image.height) - side) / 2,
        side, side, 0, 0, 128, 128
      );
      state.admin.logo = canvas.toDataURL('image/png');
      toast('Logo ready. Click Save & apply to use it.');
    } catch (error) {
      toast('Could not use that logo: ' + (error && error.message ? error.message : String(error)));
    }
  }

  function resetAdminSettings() {
    var pin = state.admin.pin;
    state.admin = {};
    for (var key in DEFAULT_ADMIN) {
      state.admin[key] = key === 'roomTitles' || key === 'chatTitles' ? {} : DEFAULT_ADMIN[key];
    }
    state.admin.pin = pin;
    saveChannelMeta();
    applyGroupSettings();
    applyTitles();
    if (state.room && state.self) renderMessages();
    showAdminPanel();
    toast('Defaults loaded. Click Save & apply to finish.');
  }

  function init() {
    applyAdminSettings();
    applyTitles();
    setMobileTab('chats');
    startUpdateChecks();
    fillAccountForm(null);

    $('account-form').addEventListener('submit', function (event) {
      handleAccountFormSubmit(event).catch(function (error) {
        toast('Could not save account: ' + (error && error.message ? error.message : String(error)));
      });
    });
    $('add-account').addEventListener('click', function () { showAccountForm(null); });
    $('cancel-account').addEventListener('click', function () { showAccountList(); });
    $('account-list').addEventListener('click', handleAccountListClick);

    $('custom-icon').addEventListener('input', function () {
      if ($('custom-icon').value.trim()) {
        state.selectedEmoji = '';
        state.pendingAvatar = '';
        renderEmojiPicker();
      }
      updateAvatarPreview();
    });
    $('accent').addEventListener('input', updateAvatarPreview);
    $('upload-avatar').addEventListener('click', function () { $('avatar-file').click(); });
    $('avatar-file').addEventListener('change', handleAvatarFile);
    $('remove-avatar').addEventListener('click', function () {
      state.pendingAvatar = '';
      updateAvatarPreview();
    });

    $('message-form').addEventListener('submit', sendMessage);
    $('reply-cancel').addEventListener('click', function () {
      state.replyTo = null;
      renderReplyBar();
      $('message-input').focus();
    });
    $('attach-button').addEventListener('click', function () { $('file-input').click(); });
    $('file-input').addEventListener('change', function (event) {
      var files = Array.prototype.slice.call(event.target.files || []);
      event.target.value = '';
      if (!files.length) return;
      state.pendingFiles = state.pendingFiles.concat(files);
      renderAttachmentTray();
      $('message-input').focus();
    });
    $('attachment-tray').addEventListener('click', function (event) {
      var button = event.target.closest ? event.target.closest('[data-index]') : null;
      if (!button) return;
      state.pendingFiles.splice(Number(button.dataset.index), 1);
      renderAttachmentTray();
    });
    $('messages').addEventListener('click', function (event) {
      var replyButton = event.target.closest ? event.target.closest('[data-reply-message]') : null;
      if (replyButton) { setReplyTarget(replyButton.dataset.replyMessage); return; }
      var jump = event.target.closest ? event.target.closest('[data-reply-jump]') : null;
      if (jump) {
        var nodes = $('messages').querySelectorAll('[data-message-id]');
        for (var i = 0; i < nodes.length; i++) {
          if (nodes[i].dataset.messageId === jump.dataset.replyJump) {
            nodes[i].scrollIntoView({ behavior: 'smooth', block: 'center' });
            nodes[i].classList.add('flash');
            break;
          }
        }
        return;
      }
      var remove = event.target.closest ? event.target.closest('[data-delete-message]') : null;
      if (remove) {
        var target = findMessageById(remove.dataset.deleteMessage);
        if (!canDeleteMessage(target)) { toast('You can only delete your own messages.'); return; }
        deleteMessageById(remove.dataset.deleteMessage);
        return;
      }
      var button = event.target.closest ? event.target.closest('.file-open') : null;
      if (!button) return;
      var url = state.fileUrls[button.dataset.fileToken];
      if (!url) {
        toast('That file came from an earlier session. Send it again to open it here.');
        return;
      }
      window.open(url, '_blank', 'noopener');
    });
    $('room-channel').addEventListener('click', function () { openConversation(ROOM_CONVERSATION); });
    $('channel-list').addEventListener('click', function (event) {
      var button = event.target.closest ? event.target.closest('[data-channel]') : null;
      if (button && button.dataset.channel) openConversation(channelConversation(button.dataset.channel));
    });
    $('edit-group').addEventListener('click', editDefaultGroup);
    $('new-dm').addEventListener('click', openDmPicker);
    $('voice-join').addEventListener('click', function () { joinVoice().catch(function (e) { setVoiceError((e && e.message) ? e.message : String(e)); renderVoicePanel(); }); });
    $('voice-mute').addEventListener('click', toggleVoiceMute);
    $('voice-deafen').addEventListener('click', toggleVoiceDeafen);
    $('voice-noise').addEventListener('click', function () { toggleVoiceNoiseSuppression().catch(function (e) { setVoiceError((e && e.message) ? e.message : String(e)); renderVoicePanel(); }); });
    $('voice-leave').addEventListener('click', function () { leaveVoice(false); });
    $('dm-picker-close').addEventListener('click', function () { $('dm-modal').hidden = true; });
    $('dm-search').addEventListener('input', function (event) { renderDmPicker(event.target.value); });
    $('dm-picker-list').addEventListener('click', function (event) {
      var button = event.target.closest ? event.target.closest('[data-user]') : null;
      if (!button || !button.dataset.user) return;
      $('dm-modal').hidden = true;
      openConversation(button.dataset.user);
    });
    $('dm-list').addEventListener('click', function (event) {
      var button = event.target.closest ? event.target.closest('[data-user]') : null;
      if (button && button.dataset.user) openConversation(button.dataset.user);
    });
    $('request-list').addEventListener('click', handleRequestListClick);
    $('rename-room').addEventListener('click', renameRoom);
    $('rename-chat').addEventListener('click', renameChatTitle);
    $('member-list').addEventListener('click', function (event) {
      var button = event.target.closest ? event.target.closest('[data-user]') : null;
      if (button && button.dataset.user) openConversation(button.dataset.user);
    });
    $('mobile-back').addEventListener('click', function () { setMobileTab('chats'); });
    Array.prototype.forEach.call(document.querySelectorAll('[data-mobile-tab]'), function (button) {
      button.addEventListener('click', function () { setMobileTab(button.dataset.mobileTab); });
    });
    $('manage-accounts').addEventListener('click', function () {
      leaveRoom().catch(function (error) { toast('Leave warning: ' + error.message); });
    });
    $('leave-room').addEventListener('click', function () {
      leaveRoom().catch(function (error) { toast('Leave warning: ' + error.message); });
    });

    Array.prototype.forEach.call(document.querySelectorAll('[data-admin-open]'), function (button) {
      button.addEventListener('click', openAdmin);
    });

    document.addEventListener('keydown', function (event) {
      if ((event.ctrlKey && event.shiftKey && (event.key === 'D' || event.key === 'd')) || event.key === 'F12') {
        event.preventDefault();
        openAdmin();
      }
    });
    $('admin-close').addEventListener('click', function () { $('admin-modal').hidden = true; });
    $('admin-unlock').addEventListener('click', handleAdminUnlock);
    $('admin-pin').addEventListener('keydown', function (event) {
      if (event.key === 'Enter') handleAdminUnlock();
    });
    $('super-unlock').addEventListener('click', handleSuperUnlock);
    $('super-password').addEventListener('keydown', function (event) {
      if (event.key === 'Enter') handleSuperUnlock();
    });
    $('admin-add-category').addEventListener('click', handleAddCategory);
    $('admin-category-name').addEventListener('keydown', function (event) {
      if (event.key === 'Enter') handleAddCategory();
    });
    $('admin-add-channel').addEventListener('click', handleAddChannel);
    $('admin-channel-name').addEventListener('keydown', function (event) {
      if (event.key === 'Enter') handleAddChannel();
    });
    $('admin-channel-list').addEventListener('click', function (event) {
      var categoryButton = event.target.closest ? event.target.closest('[data-admin-delete-category]') : null;
      if (categoryButton) {
        handleAdminDeleteCategory(categoryButton.dataset.adminDeleteCategory);
        return;
      }
      var channelButton = event.target.closest ? event.target.closest('[data-admin-delete-channel]') : null;
      if (channelButton) handleAdminDeleteChannel(channelButton.dataset.categoryId, channelButton.dataset.adminDeleteChannel);
    });
    $('admin-save').addEventListener('click', function () {
      handleAdminSave().catch(function (error) {
        toast('Could not save settings: ' + (error && error.message ? error.message : String(error)));
      });
    });
    $('admin-reset').addEventListener('click', resetAdminSettings);
    $('admin-folder').addEventListener('click', chooseBrowserDownloadDir);
    $('admin-clear-history').addEventListener('click', clearAllHistory);
    $('admin-lock').addEventListener('click', function () {
      state.devMode = false;
      state.superMode = false;
      $('admin-modal').hidden = true;
      $('admin-panel').hidden = true;
      $('admin-gate').hidden = true;
      renderMessages();
      updateAdminControls();
      toast('Dev admin locked.');
    });
    var superOffline = $('admin-super-offline-list');
    if (superOffline) {
      superOffline.addEventListener('click', function (event) {
        var button = event.target.closest ? event.target.closest('[data-admin-delete-offline]') : null;
        if (button) handleAdminDeleteOffline(button.dataset.adminDeleteOffline);
      });
    }
    var blockedList = $('admin-blocked-list');
    if (blockedList) {
      blockedList.addEventListener('click', function (event) {
        var button = event.target.closest ? event.target.closest('[data-admin-unblock]') : null;
        if (button) unblockUser(button.dataset.adminUnblock);
      });
    }
    $('admin-login-list').addEventListener('click', function (event) {
      var login = event.target.closest ? event.target.closest('[data-admin-login]') : null;
      if (login) { handleAdminLogin(login.dataset.adminLogin); return; }
      var del = event.target.closest ? event.target.closest('[data-admin-delete]') : null;
      if (del) handleAdminDeleteAccount(del.dataset.adminDelete);
    });
    $('admin-logo-file').addEventListener('change', function (event) {
      handleAdminLogo(event).catch(function (error) {
        toast('Could not use that logo: ' + (error && error.message ? error.message : String(error)));
      });
    });

    $('password-cancel').addEventListener('click', function () { $('password-modal').hidden = true; });
    $('password-continue').addEventListener('click', function () {
      handlePasswordContinue().catch(function (error) {
        toast('Could not continue: ' + (error && error.message ? error.message : String(error)));
      });
    });
    $('password-input').addEventListener('keydown', function (event) {
      if (event.key === 'Enter') $('password-continue').click();
    });

    renderAccountList();
    renderAttachmentTray();
    renderReplyBar();
    var account = currentOrFirstAccount();
    if (account && account.passwordHash && account.autoLogin !== false) {
      autoJoin(account).catch(function (error) {
        toast('Auto-join failed: ' + (error && error.message ? error.message : String(error)));
      });
    } else if (state.store.accounts.length) {
      showAccountList();
      if (account && !account.passwordHash) openPasswordModal(account, 'set');
    } else {
      showAccountForm(null);
    }
  }

  window.__gcChatTest = {
    keepAccounts: function () {
      state.store.accounts.forEach(function (account) { account.temporary = false; });
      saveStore();
      return state.store.accounts.length;
    },
    seedCypherusAccounts: function () {
      var now = Date.now();
      state.store.accounts.push({
        id: 'acc_cypherus_seed_' + now,
        name: 'Cypherus',
        icon: '👑',
        color: '#23a55a',
        key: '',
        userId: '',
        passwordHash: '',
        autoLogin: false,
        temporary: false,
        avatar: ''
      });
      state.store.accounts.push({
        id: 'acc_cypherus_seed_dup_' + now,
        name: '  cypherus  ',
        icon: '👑',
        color: '#23a55a',
        key: '',
        userId: '',
        passwordHash: '',
        autoLogin: false,
        temporary: false,
        avatar: ''
      });
      saveStore();
      renderAccountList();
      renderAdminAccounts();
      return state.store.accounts.length;
    },
    purgeCypherusAccounts: function () { return purgeCypherusAccounts(); },
    getAccountNames: function () {
      return state.store.accounts.map(function (account) { return account.name; });
    },
    voice: {
      joinFake: function () {
        state.voice.joined = true;
        state.voice.joining = false;
        state.voice.muted = false;
        state.voice.deafened = false;
        state.voice.speaking = {};
        if (state.self) state.voice.speaking[state.self.userId] = false;
        renderVoicePanel();
      },
      seedRemote: function (userId, name, joined, muted, deafened) {
        state.voice.peerState[userId] = { joined: !!joined, muted: !!muted, deafened: !!deafened };
        if (joined) {
          state.voice.remoteStreams[userId] = state.voice.remoteStreams[userId] || new MediaStream();
        } else {
          delete state.voice.remoteStreams[userId];
        }
        renderVoicePanel();
      },
      setMuted: function (v) { state.voice.muted = !!v; if (state.self && v) state.voice.speaking[state.self.userId] = false; renderVoicePanel(); },
      setDeafened: function (v) { state.voice.deafened = !!v; setRemoteAudioEnabled(!state.voice.deafened); renderVoicePanel(); },
      setNoise: function (v) { state.voice.noiseSuppression = !!v; renderVoicePanel(); },
      leave: function () { leaveVoice(true); },
      joined: function () { return !!state.voice.joined; },
      remoteCount: function () { return Object.keys(state.voice.peerState).length; }
    }
  };

  init();
})();
