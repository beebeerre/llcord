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
  var WEB_CHAT_CONVERSATION = '__webchat__';
  var STORE_KEY = 'gcchat.v1.store';
  var PEOPLE_PREFIX = 'gcchat.v1.people.';
  var OUTBOX_KEY = 'gcchat.v1.outbox';
  var LEGACY_PROFILE_KEY = 'gcchat.v1.profile';
  var RELATIONSHIP_PREFIX = 'gcchat.v1.relationships.';
  var EMOJIS = ['💬','😀','😎','🎮','🔥','🌙','⭐','🎵','🐱','🐶','🦊','🐼','🐸','💀','👻','🤖','👽'];
  var HISTORY_LIMIT = 400;
  var REQUEST_LIMIT = 20;
  var ADMIN_KEY = 'gcchat.v1.admin';
  var ADMIN_PIN = 'THESCARYARACHNIDISKEY';
  var SUPER_PASSWORD = 'SUPERSECRETKEYTHATNOONEWILLFIND';
  var ADMIN_ACCOUNT_NAME = 'Cypherus';
  var PURGED_MEMBER_IDS = ['v3yJDB'];
  var ROOM_BRAND_NAME = 'Looeys Little Circus';
  var DEFAULT_ADMIN = {
    pin: ADMIN_PIN,
    appName: 'LLCord',
    roomId: ROOM_ID,
    password: ROOM_PASSWORD,
    roomTitles: {},
    chatTitles: {},
    groupIcon: '🎪',
    groupDescription: 'Main group chat - everyone in the room',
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
    selectedEmoji: '🙂',
    pendingAvatar: '',
    history: {},
    unread: {},
    people: {},
    outbox: [],
    flushingOutbox: false,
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

  function escapeRegExp(value) {
    return String(value || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  function formatText(value) {
    var html = escapeHtml(value).replace(/\r?\n/g, '<br>');
    // highlight mention of current user
    if (state.account && state.account.name) {
      var name = String(state.account.name).trim();
      if (name) {
        var re = new RegExp('(^|[\\s(])@(' + escapeRegExp(name) + ')(?=$|[\\s.,!?:;)])', 'ig');
        html = html.replace(re, function (_m, pre, mention) { return pre + '<span class="mention">@' + mention + '</span>'; });
      }
    }
    // generic @mentions
    html = html.replace(/(^|[\s(>])@([A-Za-z0-9_]{2,32})(?=$|[\s.,!?:;)<])/g, function (m, pre, handle) {
      return pre + '<span class="mention">@' + handle + '</span>';
    });
    return html;
  }

  function messageMentionsMe(text) {
    if (!state.account || !state.account.name) return false;
    var name = String(state.account.name).trim();
    if (!name) return false;
    var re = new RegExp('(^|[\\s(])@' + escapeRegExp(name) + '(?=$|[\\s.,!?:;)])', 'i');
    return re.test(String(text || ''));
  }

  function playPingSound() {
    try {
      var Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      var ctx = playPingSound._ctx || new Ctx();
      playPingSound._ctx = ctx;
      if (ctx.state === 'suspended') ctx.resume().catch(function () {});
      var now = ctx.currentTime;
      function tone(freq, start, dur, gain) {
        var osc = ctx.createOscillator();
        var g = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, now + start);
        g.gain.setValueAtTime(0.0001, now + start);
        g.gain.exponentialRampToValueAtTime(gain, now + start + 0.01);
        g.gain.exponentialRampToValueAtTime(0.0001, now + start + dur);
        osc.connect(g);
        g.connect(ctx.destination);
        osc.start(now + start);
        osc.stop(now + start + dur + 0.02);
      }
      tone(880, 0, 0.16, 0.2);
      tone(1320, 0.08, 0.24, 0.16);
    } catch (e) {}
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
    var store = { accounts: [], activeId: null, sessionAccountId: null };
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
        store.sessionAccountId = typeof parsed.sessionAccountId === 'string' ? parsed.sessionAccountId : null;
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

    // Migrate legacy temporary accounts to persistent saved accounts.
    var migratedTemporary = false;
    store.accounts.forEach(function (account) {
      if (account.temporary === true) { account.temporary = false; migratedTemporary = true; }
    });
    if (migratedTemporary) {
      try { localStorage.setItem(STORE_KEY, JSON.stringify(store)); } catch (e) {}
    }
    var keptAccounts = store.accounts.filter(function (account) {
      return !matchesPurgedMember(account.id) && !matchesPurgedMember(account.userId);
    });
    if (keptAccounts.length !== store.accounts.length) {
      store.accounts = keptAccounts;
      if (!getAccountFromStore(store, store.activeId)) {
        store.activeId = store.accounts.length ? store.accounts[0].id : null;
      }
      if (matchesPurgedMember(store.sessionAccountId)) store.sessionAccountId = null;
      try { localStorage.setItem(STORE_KEY, JSON.stringify(store)); } catch (e) {}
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
      if (!idKey || usedIds[idKey] || (nameKey && usedNames[nameKey])) {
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
    if (store.sessionAccountId && !getAccountFromStore(store, store.sessionAccountId)) {
      store.sessionAccountId = null;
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

  function matchesPurgedMember(value) {
    if (!value) return false;
    var normalized = String(value).replace(/^acc_/, '').toLowerCase();
    for (var i = 0; i < PURGED_MEMBER_IDS.length; i++) {
      var target = String(PURGED_MEMBER_IDS[i]).toLowerCase();
      if (normalized === target || normalized.indexOf(target) === 0) return true;
    }
    return false;
  }

  function purgeRequestedMember(includeRelationships) {
    var removed = false;
    var accounts = state.store.accounts.filter(function (account) {
      var drop = matchesPurgedMember(account.id) || matchesPurgedMember(account.userId);
      if (drop) removed = true;
      return !drop;
    });
    if (removed) {
      state.store.accounts = accounts;
      if (!getAccountFromStore(state.store, state.store.activeId)) {
        state.store.activeId = accounts.length ? accounts[0].id : null;
      }
      if (matchesPurgedMember(state.store.sessionAccountId)) state.store.sessionAccountId = null;
      if (state.account && (matchesPurgedMember(state.account.id) || matchesPurgedMember(state.account.userId))) {
        state.account = null;
      }
      saveStore();
    }

    var prefix = 'gcchat.v1.history.' + state.roomId + '.';
    Object.keys(state.people || {}).forEach(function (id) {
      if (matchesPurgedMember(id)) { delete state.people[id]; removed = true; }
    });
    if (removed) savePeople();
    for (var i = localStorage.length - 1; i >= 0; i--) {
      var key = localStorage.key(i);
      if (!key || key.indexOf(prefix) !== 0) continue;
      var conversation = key.slice(prefix.length);
      if (matchesPurgedMember(conversation)) {
        localStorage.removeItem(key);
        if (state.history[conversation]) delete state.history[conversation];
        removed = true;
        continue;
      }
      var list = null;
      try { list = JSON.parse(localStorage.getItem(key) || '[]'); } catch (e) { list = null; }
      if (!Array.isArray(list)) continue;
      var next = list.filter(function (message) {
        return !message || !matchesPurgedMember(message.from);
      });
      if (next.length !== list.length) {
        try { localStorage.setItem(key, JSON.stringify(next)); } catch (e) {}
        state.history[conversation] = next;
        removed = true;
      }
    }

    if (includeRelationships && state.self) {
      ['accepted', 'blocked', 'requests'].forEach(function (group) {
        var data = state.relationships[group] || {};
        Object.keys(data).forEach(function (id) {
          if (matchesPurgedMember(id)) { delete data[id]; removed = true; }
        });
      });
      if (removed) saveRelationships();
      if (matchesPurgedMember(state.active)) state.active = ROOM_CONVERSATION;
    }
    return removed;
  }

  function deleteTemporaryAccount(id, notify) {
    var account = getAccount(id);
    if (!account || !account.temporary) return false;
    if (isAdminAccount(account)) return false;
    var userId = (state.self && state.account && state.account.id === id) ? state.self.userId : (account.userId || '');
    state.store.accounts = state.store.accounts.filter(function (item) { return item.id !== id; });
    if (state.store.activeId === id) {
      state.store.activeId = state.store.accounts.length ? state.store.accounts[0].id : null;
    }
    if (state.account && state.account.id === id) state.account = null;
    saveStore();
    if (userId) {
      try { localStorage.removeItem(RELATIONSHIP_PREFIX + state.roomId + '.' + userId); } catch (e) {}
      if (state.people && state.people[userId]) { delete state.people[userId]; savePeople(); }
    }
    if (notify !== false) toast('Temporary account deleted.');
    return true;
  }

  function purgeCypherusAccounts() {
    // Keep saved accounts intact (including Cypherus). This is now a no-op for compatibility.
    renderAccountList();
    renderAdminAccounts();
    return 0;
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
      icon: (custom || state.selectedEmoji || '🙂').slice(0, 8),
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
      var icon = custom || state.selectedEmoji || '🙂';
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
        '<small>' + (isAdminAccount(account) ? 'Admin - ' : '') + (account.temporary ? 'Temporary - deleted when you leave - ' : 'Saved identity - ') + escapeHtml(String(account.id).replace('acc_', '').slice(0, 8)) + '</small></span>' +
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
  var UPDATE_APPLIED_KEY = 'gcchat.v1.appliedVersion';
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
      var join = UPDATE_URL.indexOf('?') === -1 ? '?' : '&';
      var url = UPDATE_URL + join + 't=' + Date.now();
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

  function notifyAppliedUpdate() {
    try {
      var seen = localStorage.getItem(UPDATE_SEEN_KEY) || '';
      var applied = localStorage.getItem(UPDATE_APPLIED_KEY) || '';
      if (seen && seen === APP_VERSION && applied !== APP_VERSION) {
        localStorage.setItem(UPDATE_APPLIED_KEY, APP_VERSION);
        toast('LLCord updated to ' + APP_VERSION);
      } else if (!applied) {
        localStorage.setItem(UPDATE_APPLIED_KEY, APP_VERSION);
      }
    } catch (e) {}
  }

  function startUpdateChecks() {
    var btn = $('update-reload');
    var dismiss = $('update-dismiss');
    if (btn) btn.addEventListener('click', function () {
      try { window.location.reload(); } catch (e) { window.location.href = window.location.href; }
    });
    if (dismiss) dismiss.addEventListener('click', hideUpdateBanner);
    notifyAppliedUpdate();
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
    return !!conversation && conversation !== ROOM_CONVERSATION && !isChannelConversation(conversation) && !isWebChatConversation(conversation);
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

  function rememberRequest(){ return false; }

  function sendRequestAction(){ return Promise.resolve(); }

  function addRequestMessagesToHistory(userId, request) {
    if (!request || !Array.isArray(request.messages)) return;
    request.messages.forEach(function (message) { addHistory(userId, normalizeRequestMessage(message, message.from)); });
  }

  function finalizeRequest(){}

  function handleRequestAction(){}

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

  function handleRequestListClick(){}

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
    renderMessages();
    toast('Person blocked. Their messages will be ignored.');
  }

  function unblockUser(userId) {
    if (!userId || !state.relationships.blocked[userId]) return;
    delete state.relationships.blocked[userId];
    saveRelationships();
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
  function isWebChatConversation(conversation) { return conversation === '__webchat__'; }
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
    if (description) description.hidden = true;
    var edit = $('edit-group');
    if (edit) edit.hidden = true;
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
    if (isWebChatConversation(conversation)) return 'Web chat';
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
    if (groupButton) groupButton.hidden = true;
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
    }

  function clearUnread(conversation) {
    if (!state.unread[conversation]) return;
    delete state.unread[conversation];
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
    state.store.sessionAccountId = account.id;
    saveStore();
    state.account = account;
    $('auto-join-name').textContent = account.name;
    $('auto-join-note').hidden = false;
    try {
      await startRoom(state.roomId, state.password, account);
      state.store.sessionAccountId = account.id;
      state.store.activeId = account.id;
      saveStore();
    } catch (error) {
      saveStore();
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
    if (state.room) await leaveRoom({ preserveSession: true });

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
    loadPeople();
    loadOutbox();
    state.active = ROOM_CONVERSATION;
    state.history = {};
    state.unread = {};

    profileState.onChange(function () {
      renderMessages();
      renderSidebar();
      rememberPeople();
      if ($('dm-modal') && !$('dm-modal').hidden) renderDmPicker(($('dm-search') && $('dm-search').value) || '');
      if (state.active && isDmConversation(state.active)) {
        var profile = profileFor(state.active);
        $('chat-title').textContent = profile.name || 'Direct message';
        $('chat-avatar').innerHTML = avatarHtml(profile, 'small');
      }
    });

    chatAction.onMessage(function (message, context) {
      if (!message || typeof message !== 'object') return;
      var from = context && context.userId ? context.userId : message.from;
      if (!from || !state.self || from === state.self.userId) return;
      if (matchesPurgedMember(from)) return;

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
        kind: message.kind === 'dm' ? 'dm' : (message.kind === 'webchat' ? 'webchat' : (channelId ? 'channel' : 'room')),
        channel: channelId,
        replyTo: parseReplyTo(message.replyTo)
      };

      var mentioned = messageMentionsMe(record.text);
      if (record.kind === 'dm') {
        if (record.to !== state.self.userId) return;
        if (isBlocked(from)) return;
        if (addHistory(from, record)) {
          if (state.active === from) renderMessages();
          else {
            markUnread(from);
            toast(record.name + ' sent you a direct message');
          }
          if (mentioned) {
            playPingSound();
            toast(record.name + ' mentioned you');
          }
        }
      } else {
        var conversation = record.kind === 'channel' ? channelConversation(record.channel) : (record.kind === 'webchat' ? '__webchat__' : ROOM_CONVERSATION);
        if (addHistory(conversation, record)) {
          if (state.active === conversation) renderMessages();
          else {
            markUnread(conversation);
            if (record.kind === 'channel') toast(record.name + ' sent a message in #' + channelName(record.channel));
            if (record.kind === 'webchat') toast(record.name + ' sent a message in Web chat');
          }
          if (mentioned) {
            playPingSound();
            toast(record.name + ' mentioned you');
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
      if (matchesPurgedMember(from)) return;

      if (message.kind === 'file' && message.file) {
        if (message.to && message.to !== state.self.userId) return;
        if (message.to && isBlocked(from)) {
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

    room.onUserJoin(function () { updateStatus(); renderSidebar(); rememberPeople(); broadcastChannelMeta(true); flushOutbox().catch(function () {}); }, { replay: true });
    room.onUserLeave(function () {
      updateStatus();
      renderSidebar();
      if (state.devMode) renderAdminAccounts();
    });
    room.onPeerJoin(function (peerId) { updateStatus(); renderSidebar(); rememberPeople(); flushOutbox().catch(function () {}); if (state.voice.joined) sendVoiceState(peerId); }, { replay: true });
    room.onPeerLeave(function (peerId) { updateStatus(); removeRemoteVoiceUser(voiceUserId(peerId)); renderVoicePanel(); });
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
    purgeRequestedMember(true);
    migrateAcceptedFromHistory();
    broadcastChannelMeta(true);
    setVoiceError('');

    applyTitles();
    rememberPeople();
    $('self-name').textContent = account.name;
    $('self-avatar').innerHTML = account.avatar ? '<img src="' + account.avatar + '" alt="">' : escapeHtml(account.icon);
    $('self-avatar').style.setProperty('--avatar-color', account.color);
    $('self-id').textContent = state.self.userId.slice(0, 12) + '...';

    $('setup').hidden = true;
    $('chat').hidden = false;
    openConversation(ROOM_CONVERSATION);
    updateStatus();
    renderVoicePanel();
    flushOutbox().catch(function () {});
    $('message-input').focus();
  }

  async function leaveRoom(options) {
    if (!state.room) return;
    options = options || {};
    var preserveSession = !!options.preserveSession;
    var preserveTemporary = !!options.preserveTemporary;
    var leavingAccountId = state.account ? state.account.id : null;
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

    if (!preserveSession) { state.store.sessionAccountId = null; saveStore(); }
    if (!preserveTemporary && leavingAccountId) deleteTemporaryAccount(leavingAccountId, false);

    $('chat').hidden = true;
    $('setup').hidden = false;
    $('message-input').value = '';
    $('connection-status').textContent = 'Offline';
    $('connection-status').className = 'status offline';
    if (state.store.accounts.length) showAccountList(); else showAccountForm(null);
    updateAdminControls();
    renderVoicePanel();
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
      : 'Waiting for peers...';
    $('connection-status').className = 'status ' + (peers > 0 ? 'online' : 'offline');
  }

  function voiceUserId(peerId) {
    if (!state.room) return peerId;
    try { if (state.room.getPeerUserId) return state.room.getPeerUserId(peerId) || peerId; } catch (e) {}
    return peerId;
  }

  function peerIdsForUser(userId) {
    if (!state.room || !userId) return [];
    try {
      if (state.room.getUsers) {
        var users = state.room.getUsers() || {};
        var info = users[userId];
        if (info && Array.isArray(info.peerIds)) return info.peerIds.slice();
      }
    } catch (e) {}
    var out = [];
    try {
      if (state.room.getPeers) {
        var peers = state.room.getPeers() || {};
        Object.keys(peers).forEach(function (peerId) {
          if (voiceUserId(peerId) === userId) out.push(peerId);
        });
      }
    } catch (e2) {}
    return out;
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
    var remembered = state.people && state.people[userId];
    if (remembered && remembered.name) {
      return normalizeProfile({
        name: remembered.name,
        icon: remembered.icon || '👤',
        color: remembered.color || '#747f8d',
        avatar: remembered.avatar || ''
      });
    }
    return profileFromHistory(userId) || { name: 'Member ' + String(userId || '').slice(0, 6), icon: '👤', color: '#747f8d', avatar: '' };
  }

  function peopleKey() {
    return PEOPLE_PREFIX + String(state.roomId || ROOM_ID);
  }

  function loadPeople() {
    try {
      var parsed = JSON.parse(localStorage.getItem(peopleKey()) || '{}');
      state.people = parsed && typeof parsed === 'object' ? parsed : {};
    } catch (e) {
      state.people = {};
    }
  }

  function savePeople() {
    try { localStorage.setItem(peopleKey(), JSON.stringify(state.people)); } catch (e) {}
  }

  function rememberPeople() {
    if (!state.room || !state.self) return;
    var users = {};
    try { users = state.room.getUsers() || {}; } catch (e) { return; }
    var changed = false;
    Object.keys(users).forEach(function (id) {
      if (!id || id === state.self.userId || matchesPurgedMember(id)) return;
      var profile = profileFor(id);
      var name = String(profile.name || '').trim();
      if (!name || /^Web [A-Z]$/.test(name) || isCypherusName(name)) return;
      var color = safeColor(profile.color);
      var icon = profile.icon || '👤';
      var avatar = profile.avatar || '';
      var previous = state.people[id];
      if (previous && previous.name === name && previous.icon === icon && previous.color === color && previous.avatar === avatar) return;
      state.people[id] = { name: name, icon: icon, color: color, avatar: avatar, ts: Date.now() };
      changed = true;
    });
    if (changed) savePeople();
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
    Object.keys(state.people || {}).forEach(function (id) {
      if (online[id] || found[id]) return;
      var rec = state.people[id];
      if (!rec || !rec.name || isCypherusName(rec.name)) return;
      found[id] = {
        id: id,
        name: rec.name,
        icon: rec.icon || '👤',
        color: safeColor(rec.color),
        avatar: rec.avatar || ''
      };
    });
    return Object.keys(found).map(function (id) { return found[id]; });
  }

  function renderMembers() {
    renderDmList();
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
    var users = state.room && state.room.getUsers ? state.room.getUsers() : {};
    Object.keys(users).forEach(function (id) { if (id !== state.self.userId) ids[id] = true; });
    knownOfflineUsers().forEach(function (user) { if (user.id !== state.self.userId) ids[user.id] = true; });
    Object.keys(state.relationships.accepted).forEach(function (id) { if (id !== state.self.userId) ids[id] = true; });
    Object.keys(state.history).forEach(function (id) { if (isDmConversation(id) && id !== state.self.userId) ids[id] = true; });
    Object.keys(state.unread).forEach(function (id) { if (isDmConversation(id) && id !== state.self.userId) ids[id] = true; });
    var idList = Object.keys(ids).filter(function (id) {
      if (!id || isBlocked(id) || matchesPurgedMember(id)) return false;
      var profile = profileFor(id);
      var name = String((profile && profile.name) || '').trim();
      var hasHistory = getHistory(id).length > 0;
      var hasUnread = !!state.unread[id];
      var isKnown = !!(state.relationships.accepted[id] || state.relationships.requests[id] || state.relationships.blocked[id]);
      var isOnline = !!(state.room && state.room.getUsers && state.room.getUsers()[id]);
      if (!name) return false;
      if (!hasHistory && !hasUnread && !isKnown && /^Member\s+[A-Za-z0-9_-]+$/.test(name) && !isOnline) return false;
      return true;
    });
    idList.sort(function (a, b) {
      var aOnline = !!users[a], bOnline = !!users[b];
      if (aOnline !== bOnline) return aOnline ? -1 : 1;
      var aList = getHistory(a);
      var bList = getHistory(b);
      var aTs = aList.length ? Number(aList[aList.length - 1].ts) || 0 : 0;
      var bTs = bList.length ? Number(bList[bList.length - 1].ts) || 0 : 0;
      if (aTs !== bTs) return bTs - aTs;
      return String(profileFor(a).name || '').localeCompare(String(profileFor(b).name || ''));
    });

    list.innerHTML = '';
    if (!idList.length) {
      list.innerHTML = '<div class="empty-list-note">No peers found yet.</div>';
      return;
    }
    idList.forEach(function (id) {
      var profile = profileFor(id);
      var unread = state.unread[id] || 0;
      var row = document.createElement('button');
      row.type = 'button';
      row.className = 'dm-row' + (state.active === id ? ' active' : '');
      row.dataset.user = id;
      var online = !!(state.room && state.room.getUsers && state.room.getUsers()[id]);
      var preview = getHistory(id).length ? lastMessagePreview(id) : (online ? 'Online' : 'Offline');
      row.innerHTML =
        avatarHtml(profile, 'small') +
        '<span class="dm-meta"><strong>' + escapeHtml(profile.name || 'Member') + '</strong>' +
        '<small>' + escapeHtml(preview) + '</small></span>' +
        (unread ? '<span class="unread-badge">' + escapeHtml(String(unread)) + '</span>' : '');
      list.appendChild(row);
    });
  }

  function renderRequests(){} 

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
      list.innerHTML = '<div class="empty-list-note">No people found yet.</div>';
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
        '<small>' + (online ? 'Online' : 'Offline') + '</small></span>';
      list.appendChild(button);
    });
  }

  function isHiddenWebChannel(channel) {
    return !!channel && /^web-?channel$/i.test(String(channel.name || '').trim());
  }

  function ensureWebChannel() {
    var cats = channelList();
    for (var i = 0; i < cats.length; i++) {
      var channels = cats[i].channels || [];
      for (var j = 0; j < channels.length; j++) {
        if (isHiddenWebChannel(channels[j])) return channels[j];
      }
    }
    var category = cats[0];
    if (!category) {
      category = { id: 'cat_web_internal', name: 'System', channels: [] };
      cats.push(category);
      state.admin.categories = cats;
    }
    category.channels = category.channels || [];
    var ch = { id: 'chan_web_internal', name: 'web-channel' };
    category.channels.push(ch);
    return ch;
  }

  function isWebClient() { return true; }
  function openWebChat() { openConversation('__webchat__'); }

  function renderSidebar() {
    var list = $('channel-list');
    if (!list) return;
    applyGroupSettings();
    list.innerHTML = '';
    channelList().forEach(function (category) {
      var visibleChannels = (category.channels || []).filter(function (channel) { return !isHiddenWebChannel(channel); });
      if (!visibleChannels.length) return;
      var block = document.createElement('div');
      block.className = 'category-block';
      var label = document.createElement('div');
      label.className = 'category-label';
      label.textContent = category.name || 'Category';
      block.appendChild(label);
      visibleChannels.forEach(function (channel) {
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
    syncActiveConversation();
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
    var isWebChat = isWebChatConversation(state.active);
    var isDm = isDmConversation(state.active);
    var isGroup = isRoom || isChannel || isWebChat;
    var profile = isGroup ? null : profileFor(state.active);
    var isBlockedDm = isDm && isBlocked(state.active);
    $('conversation-title').textContent = chatTitle(state.active);
    $('conversation-subtitle').textContent = isChannel
      ? ''
      : isWebChat
        ? 'Private web-only chat'
      : isRoom
        ? ''
        : isBlockedDm
          ? 'Blocked - messages are ignored'
          : 'Direct message';

    var input = $('message-input');
    var attach = $('attach-button');
    if (input) {
      input.disabled = !!isBlockedDm;
      input.placeholder = isBlockedDm ? 'This person is blocked.' : 'Write a message or attach files…';
    }
    if (attach) attach.disabled = !!isBlockedDm;

    var messages = getHistory(state.active);
    var container = $('messages');
    if (!messages.length) {
      var title = isBlockedDm ? 'This person is blocked' : 'No messages yet';
      var note = isBlockedDm ? 'Unblock them from Developer settings to chat again.' : (isDm ? 'Send the first message.' : 'No messages yet.');
      container.innerHTML = '<div class="empty-state"><div><strong>' + escapeHtml(title) + '</strong><span>' + escapeHtml(note) + '</span></div></div>';
    } else {
      container.innerHTML = messages.map(function (message, index) { return messageHtml(message, messages, index); }).join('');
      container.scrollTop = container.scrollHeight;
    }

    clearUnread(state.active);
    updateAdminControls();
    }

  function syncActiveConversation() {
    var roomBtn = $('room-channel');
    if (roomBtn) roomBtn.classList.toggle('active', state.active === ROOM_CONVERSATION);
    Array.prototype.forEach.call(document.querySelectorAll('#channel-list .channel'), function (button) {
      if (!button.dataset.channel) return;
      button.classList.toggle('active', state.active === channelConversation(button.dataset.channel));
    });
    Array.prototype.forEach.call(document.querySelectorAll('#dm-list .dm-row'), function (row) {
      if (!row.dataset.user) return;
      row.classList.toggle('active', state.active === row.dataset.user);
    });
  }

  function openConversation(conversation) {
    state.active = conversation;
    state.replyTo = null;
    renderReplyBar();
    renderMessages();
    syncActiveConversation();
    setMobileTab('thread');
    $('message-input').focus();
  }

  var FILE_CHUNK_BYTES = 512 * 1024;

  function loadOutbox() {
    try {
      var parsed = JSON.parse(localStorage.getItem(OUTBOX_KEY) || '[]');
      state.outbox = Array.isArray(parsed) ? parsed.filter(function (item) {
        return item && typeof item.to === 'string' && item.payload && typeof item.payload === 'object';
      }) : [];
    } catch (e) {
      state.outbox = [];
    }
  }

  function saveOutbox() {
    try { localStorage.setItem(OUTBOX_KEY, JSON.stringify(state.outbox.slice(-200))); } catch (e) {}
  }

  function queueOutbox(to, payload) {
    var accountId = state.account ? state.account.id : '';
    state.outbox = state.outbox.filter(function (item) {
      return !(item.accountId === accountId && item.payload && payload && item.payload.id === payload.id);
    });
    state.outbox.push({ accountId: accountId, to: to, payload: payload, ts: Date.now() });
    saveOutbox();
  }

  async function flushOutbox() {
    if (state.flushingOutbox) return;
    if (!state.room || !state.chatAction || !state.self || !state.account || !state.outbox.length) return;
    state.flushingOutbox = true;
    var accountId = state.account.id;
    var users = {};
    try { users = state.room.getUsers() || {}; } catch (e) { state.flushingOutbox = false; return; }
    var remaining = [];
    var delivered = 0;
    for (var i = 0; i < state.outbox.length; i++) {
      var item = state.outbox[i];
      if (!item || item.accountId !== accountId) { remaining.push(item); continue; }
      if (!users[item.to] || isBlocked(item.to)) { remaining.push(item); continue; }
      try { await sendChatToUser(item.to, item.payload); delivered++; }
      catch (e) { remaining.push(item); }
    }
    state.outbox = remaining;
    saveOutbox();
    state.flushingOutbox = false;
    if (delivered) {
      toast(delivered === 1 ? 'Pending message delivered' : delivered + ' pending messages delivered');
      renderSidebar();
    }
  }

  async function sendChatToUser(userId, payload) {
    if (!state.chatAction) throw new Error('Chat channel is not ready');
    var peerIds = peerIdsForUser(userId);
    if (peerIds.length) {
      var sent = 0;
      var lastErr = null;
      for (var i = 0; i < peerIds.length; i++) {
        try { await state.chatAction.send(payload, { target: peerIds[i] }); sent++; }
        catch (e) { lastErr = e; }
      }
      if (sent > 0) return true;
      if (lastErr) throw lastErr;
    }
    // No mapped live peer ID; try userId target. If recipient is offline, keep local-only message.
    var online = !!(state.room && state.room.getUsers && state.room.getUsers()[userId]);
    try { await state.chatAction.send(payload, { target: userId }); }
    catch (e) {
      if (online) throw e;
      return false;
    }
    return online;
  }

  async function sendFileAction(payload, target) {
    if (!state.fileAction) throw new Error('File channel is not ready');
    if (target) {
      var peerIds = peerIdsForUser(target);
      if (peerIds.length) {
        var sent = 0;
        var lastErr = null;
        for (var i = 0; i < peerIds.length; i++) {
          try { await state.fileAction.send(payload, { target: peerIds[i] }); sent++; }
          catch (e) { lastErr = e; }
        }
        if (sent > 0) return;
        if (lastErr) throw lastErr;
      }
      try { return await state.fileAction.send(payload, { target: target }); }
      catch (e) {
        var online = !!(state.room && state.room.getUsers && state.room.getUsers()[target]);
        if (online) throw e;
        return;
      }
    }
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
        '<button type="button" data-index="' + index + '" aria-label="Remove attachment">x</button>';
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
    var isWebChat = isWebChatConversation(conversation);
    if (isDm && isBlocked(conversation)) { toast('Unblock this person before messaging them.'); return; }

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
        kind: isDm ? 'dm' : (isChannel ? 'channel' : (isWebChatConversation(conversation) ? 'webchat' : 'room')),
        channel: channelId,
        replyTo: replyPayload(replyTo)
      };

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
        if (isDm) {
          var delivered = await sendChatToUser(conversation, payload);
          if (!delivered) {
            queueOutbox(conversation, payload);
            var offlineName = profileFor(conversation).name || 'them';
            toast('Saved for ' + offlineName + ' - it will send when they are online.');
          }
        } else {
          await state.chatAction.send(payload);
        }
      } catch (error) {
        if (isDm) {
          queueOutbox(conversation, payload);
          toast('Saved - it will send when they are online.');
        } else {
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
      temporary: false,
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
        if (isHiddenWebChannel(channel)) return;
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
    if (!window.confirm('Delete channel #' + (channel.name || 'channel') + '↩')) return;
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
    if (state.people && state.people[userId]) { delete state.people[userId]; savePeople(); }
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
    var groupDescriptionField = $('admin-group-description');
    if (groupDescriptionField) groupDescriptionField.value = groupDescription();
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
    var groupDescriptionField = $('admin-group-description');
    state.admin.groupDescription = groupDescriptionField
      ? groupDescriptionField.value.trim().slice(0, 80) || DEFAULT_ADMIN.groupDescription
      : DEFAULT_ADMIN.groupDescription;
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
    purgeRequestedMember(false);
    applyAdminSettings();
    applyTitles();
    setMobileTab('chats');
    startUpdateChecks();
    fillAccountForm(null);
    if (state.store.accounts.length) showAccountList(); else showAccountForm(null);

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
        if (!event.shiftKey) return;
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
    if ($('edit-group')) $('edit-group').addEventListener('click', editDefaultGroup);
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
    if ($('request-list')) $('request-list').addEventListener('click', handleRequestListClick);
    $('rename-room').addEventListener('click', renameRoom);
    $('rename-chat').addEventListener('click', renameChatTitle);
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
      if (event.key === 'Shift' || event.shiftKey) document.body.classList.add('shift-held');
      if ((event.ctrlKey && event.shiftKey && (event.key === 'D' || event.key === 'd')) || event.key === 'F12') {
        event.preventDefault();
        openAdmin();
      }
    });
    document.addEventListener('keyup', function (event) {
      if (event.key === 'Shift' || !event.shiftKey) document.body.classList.remove('shift-held');
    });
    window.addEventListener('blur', function () { document.body.classList.remove('shift-held'); });
    document.addEventListener('visibilitychange', function () {
      if (document.hidden) document.body.classList.remove('shift-held');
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
    var sessionAccount = getAccount(state.store.sessionAccountId);
    if (!sessionAccount) {
      var fallback = getAccount(state.store.activeId) || (state.store.accounts.length === 1 ? state.store.accounts[0] : null);
      if (fallback) {
        state.store.sessionAccountId = fallback.id;
        state.store.activeId = fallback.id;
        saveStore();
        sessionAccount = fallback;
      }
    }
    if (sessionAccount && sessionAccount.passwordHash) {
      autoJoin(sessionAccount).catch(function (error) {
        toast('Auto-join failed: ' + (error && error.message ? error.message : String(error)));
        showAccountList();
      });
    } else if (sessionAccount && !sessionAccount.passwordHash) {
      openPasswordModal(sessionAccount, 'set');
    } else if (state.store.accounts.length) {
      showAccountList();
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

