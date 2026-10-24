import { initializeApp } from "https://www.gstatic.com/firebasejs/12.4.0/firebase-app.js";
import {
  getAuth, GoogleAuthProvider, signInWithPopup, signOut, onAuthStateChanged
} from "https://www.gstatic.com/firebasejs/12.4.0/firebase-auth.js";
import {
  getFirestore, collection, addDoc, doc, setDoc, deleteDoc, updateDoc, onSnapshot,
  query, where, orderBy, limitToLast, serverTimestamp
} from "https://www.gstatic.com/firebasejs/12.4.0/firebase-firestore.js";
import { firebaseConfig } from "./firebase-config.js";

/* ---------- Constants ---------- */
const CATEGORIES = {
  "ID Card": "🪪", "Wallet": "👛", "Phone": "📱", "Earphones": "🎧", "Laptop / Tablet": "💻",
  "Books / Notes": "📚", "Keys": "🔑", "Bag": "🎒", "Bottle": "🧴", "Watch / Jewellery": "⌚",
  "Clothing": "🧥", "Other": "📦"
};
const LOCATIONS = [
  "Library", "Canteen / Cafeteria", "Main Block", "Lab Block", "Auditorium", "Sports Ground",
  "Hostel", "Parking Area", "Bus Stop", "Classroom", "Other"
];
const STOPWORDS = new Set("a an the and or of in on at to for with my is it its was this that near from black white blue red green grey gray".split(" "));
const MATCH_THRESHOLD = 45;

/* Sample items shown until real reports exist, so the board never looks empty */
const pic = (id) => `https://images.unsplash.com/photo-${id}?w=700&q=75&auto=format&fit=crop`;
const dayStr = (n) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);
const demo = (id, type, title, category, location, days, hours, photo, description, status = "open") => ({
  id: "demo-" + id, demo: true, type, title, category, location, date: dayStr(days), photo: pic(photo), description, status,
  ownerUid: "demo", ownerName: "Campus volunteer", createdAt: { toMillis: () => Date.now() - hours * 3600000 }
});
const DEMO_ITEMS = [
  demo(1, "lost", "White AirPods Pro", "Earphones", "Library", 0, 2, "1590658268037-6bf12165a8df", "White AirPods Pro in their charging case, small scratch on the lid. Left near the reading tables."),
  demo(2, "found", "AirPods in charging case", "Earphones", "Library", 0, 1, "1590658268037-6bf12165a8df", "Found white AirPods case on a reading table, second floor of the library."),
  demo(3, "lost", "Brown leather wallet", "Wallet", "Canteen / Cafeteria", 1, 5, "1627123424574-724758594e93", "Brown leather wallet with college ID and some cash. Lost during lunch."),
  demo(4, "found", "Bike keys with keychain", "Keys", "Parking Area", 0, 3, "1582139329536-e7284fece509", "Set of keys with a leather keychain found near the two-wheeler parking."),
  demo(5, "lost", "Over-ear headphones", "Earphones", "Hostel", 2, 8, "1505740420928-5e560c06d30e", "Black over-ear wireless headphones left in the hostel common room."),
  demo(6, "found", "Green steel water bottle", "Bottle", "Lab Block", 1, 20, "1602143407151-7111542de6e8", "Matte green insulated bottle left in Chemistry lab 2."),
  demo(7, "lost", "Data Structures notebook", "Books / Notes", "Classroom", 2, 26, "1531346878377-a5be20888e57", "Spiral notebook with all my DS notes for the semester. Please help!"),
  demo(8, "found", "Silver wristwatch", "Watch / Jewellery", "Auditorium", 1, 30, "1523275335684-37898b6baf30", "Analog watch found under a seat after the fest rehearsal."),
  demo(9, "lost", "Grey backpack", "Bag", "Sports Ground", 3, 48, "1553062407-98eeb64c6a62", "Grey backpack with a laptop sleeve, left near the basketball court."),
  demo(10, "found", "Tortoise-shell spectacles", "Other", "Library", 4, 72, "1574258495973-f010dfbb5371", "Prescription glasses found on a library desk.", "returned")
];
DEMO_ITEMS[1].handover = "Library help desk";
DEMO_ITEMS[3].handover = "Security office";
DEMO_ITEMS[5].handover = "Department office";
// Real reports first; sample items fill the board until there are enough real ones
const showDemo = () => state.items.length < 8;
const allItems = () => (showDemo() ? [...state.items, ...DEMO_ITEMS] : state.items);

/* ---------- State ---------- */
const state = { user: null, items: [], claims: [], myClaims: [], filters: { q: "", type: "", category: "", location: "" } };
const $ = (s) => document.querySelector(s);
const $$ = (s) => document.querySelectorAll(s);

/* ---------- Firebase init ---------- */
const configured = !String(firebaseConfig.apiKey).startsWith("PASTE");
let auth, db;
if (configured) {
  const app = initializeApp(firebaseConfig);
  auth = getAuth(app);
  db = getFirestore(app);
} else {
  $("#configWarning").classList.remove("hidden");
}

/* ---------- Helpers ---------- */
const esc = (s = "") => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
function toast(msg) {
  const t = $("#toast");
  t.textContent = msg;
  t.classList.remove("hidden");
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => t.classList.add("hidden"), 2800);
}
function timeAgo(item) {
  const ms = item.createdAt?.toMillis?.() ?? Date.now();
  const diff = (Date.now() - ms) / 1000;
  if (diff < 60) return "just now";
  if (diff < 3600) return `${Math.floor(diff / 60)} min ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)} h ago`;
  return `${Math.floor(diff / 86400)} d ago`;
}
const fmtDate = (d) => new Date(d + "T00:00").toLocaleDateString(undefined, { day: "numeric", month: "short" });
const statusOf = (it) => (it.status === "returned" ? "returned" : it.type);
function imgStyle(it) {
  return it.photo ? `style="background-image:url('${esc(it.photo)}')"` : "";
}
function requireLogin() {
  if (!configured) { toast("Configure Firebase first (see README)"); return false; }
  if (!state.user) { login(); return false; }
  return true;
}

/* ---------- Matching ---------- */
function tokens(it) {
  return new Set(
    `${it.title} ${it.description}`.toLowerCase().replace(/[^a-z0-9 ]/g, " ").split(/\s+/)
      .filter((w) => w.length > 2 && !STOPWORDS.has(w))
  );
}
function matchScore(a, b) {
  if (a.type === b.type || a.status === "returned" || b.status === "returned") return 0;
  if (!a.demo && a.ownerUid === b.ownerUid) return 0;
  const lost = a.type === "lost" ? a : b;
  const found = a.type === "found" ? a : b;
  let score = 0;
  if (a.category === b.category) score += 35;
  const ta = tokens(a), tb = tokens(b);
  const common = [...ta].filter((w) => tb.has(w)).length;
  if (ta.size && tb.size) score += (common / Math.min(ta.size, tb.size)) * 40;
  if (a.location === b.location) score += 15;
  const days = (new Date(found.date) - new Date(lost.date)) / 86400000;
  if (days >= -1 && days <= 14) score += 10 * (1 - Math.max(days, 0) / 14);
  return Math.min(99, Math.round(score));
}
function matchesFor(item) {
  return allItems()
    .filter((o) => o.id !== item.id)
    .map((o) => ({ item: o, score: matchScore(item, o) }))
    .filter((m) => m.score >= MATCH_THRESHOLD)
    .sort((x, y) => y.score - x.score);
}

/* ---------- Rendering ---------- */
function cardHTML(it, extra = "", i = 0) {
  const st = statusOf(it);
  return `
    <article class="card" data-id="${it.id}" style="animation-delay:${Math.min(i, 12) * 50}ms">
      <div class="card-img" ${imgStyle(it)}>
        ${it.photo ? "" : CATEGORIES[it.category] || "📦"}
        <span class="badge ${st}">${st}</span>
        ${extra}
      </div>
      <div class="card-body">
        <h4>${esc(it.title)}</h4>
        <div class="meta"><span>📍 ${esc(it.location)}</span><span>🕒 ${timeAgo(it)}</span></div>
        <div class="card-foot"><span class="cat-tag">${CATEGORIES[it.category] || "📦"} ${esc(it.category)}</span><span class="view-link">View details →</span></div>
      </div>
    </article>`;
}

function renderBrowse() {
  const { q, type, category, location } = state.filters;
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const items = allItems();
  $("#demoNote").classList.toggle("hidden", !showDemo());
  $$(".cat").forEach((c) => c.classList.toggle("active", c.dataset.cat === category));
  const list = items.filter((it) => {
    if (type === "returned" ? it.status !== "returned" : type && (it.type !== type || it.status === "returned")) return false;
    if (category && it.category !== category) return false;
    if (location && it.location !== location) return false;
    const hay = `${it.title} ${it.description} ${it.category} ${it.location}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });

  $("#itemGrid").innerHTML = list.map((it, i) => {
    const m = it.status !== "returned" ? matchesFor(it).length : 0;
    return cardHTML(it, m ? `<span class="match-pill">✨ ${m} match${m > 1 ? "es" : ""}</span>` : "", i);
  }).join("");
  $("#emptyState").classList.toggle("hidden", list.length > 0);
  $("#resultCount").textContent = `${list.length} item${list.length === 1 ? "" : "s"}`;
  const filtering = q.trim() || type || category || location;
  $("#listTitle").textContent = q.trim() ? `Results for "${q.trim()}"` : filtering ? "Filtered items" : "Recently reported";

  // stats
  const open = items.filter((i) => i.status !== "returned");
  $("#statLost").textContent = open.filter((i) => i.type === "lost").length;
  $("#statFound").textContent = open.filter((i) => i.type === "found").length;
  $("#statReturned").textContent = items.filter((i) => i.status === "returned").length;
  let pairs = 0;
  open.filter((i) => i.type === "lost").forEach((l) =>
    open.filter((f) => f.type === "found").forEach((f) => { if (matchScore(l, f) >= MATCH_THRESHOLD) pairs++; })
  );
  $("#statMatches").textContent = pairs;
  renderHeroes(items);
}

function renderHeroes(items) {
  const board = {};
  items.filter((i) => i.type === "found" && i.status === "returned").forEach((i) => {
    const h = (board[i.ownerUid] ||= { name: i.ownerName || "Student", photo: i.ownerPhoto, count: 0 });
    h.count++;
  });
  const top = Object.values(board).sort((a, b) => b.count - a.count).slice(0, 5);
  $("#heroesHead").classList.toggle("hidden", !top.length);
  const medals = ["🥇", "🥈", "🥉", "🏅", "🏅"];
  $("#heroesList").innerHTML = top.map((h, i) => `
    <div class="hero-card">
      <span class="medal">${medals[i]}</span>
      ${h.photo ? `<img src="${esc(h.photo)}" alt="">` : `<span class="avatar">${esc(h.name[0])}</span>`}
      <div><b>${esc(h.name)}</b><small>${h.count} item${h.count > 1 ? "s" : ""} returned</small></div>
    </div>`).join("");
}

function updateBadge() {
  if (!state.user) return $("#navBadge").classList.add("hidden");
  const pending = state.claims.filter((c) => c.status === "pending").length;
  const withMatches = state.items.filter((i) => i.ownerUid === state.user.uid && i.status !== "returned" && matchesFor(i).length).length;
  const n = pending + withMatches;
  $("#navBadge").textContent = n;
  $("#navBadge").classList.toggle("hidden", !n);
}

function renderMine() {
  const signedIn = !!state.user;
  $("#mineSignedOut").classList.toggle("hidden", signedIn);
  $("#mineContent").classList.toggle("hidden", !signedIn);
  if (!signedIn) return;

  // Incoming claims (on my items) + my outgoing claims
  const incoming = state.claims.filter((c) => c.status !== "rejected");
  const outgoing = state.myClaims;
  const chatBtn = (c) => {
    const blocked = c.status === "blocked";
    const iBlocked = blocked && c.blockedBy === state.user.uid;
    return `<button class="btn btn-sm btn-primary" data-chat="${c.id}">💬 Chat</button>`
      + (!blocked ? `<button class="btn btn-sm btn-ghost block-btn" data-block="${c.id}">🚫 Block</button>`
        : iBlocked ? `<button class="btn btn-sm btn-ghost" data-block="${c.id}">Unblock</button>` : "");
  };
  const claimRows = [
    ...incoming.map((c) => `
      <div class="claim">
        <div>
          <p><b>${esc(c.claimantName)}</b> ${c.itemType === "lost" ? "says they found your" : "wants to claim"} <b>${esc(c.itemTitle)}</b>
            ${c.status === "approved" ? `<span class="badge badge-inline found">approved</span>` : c.status === "blocked" ? `<span class="badge badge-inline lost">blocked</span>` : ""}</p>
          <p class="muted">"${esc(c.message)}"</p>
          ${c.answer ? `<p>Answer to your question: <b>${esc(c.answer)}</b></p>` : ""}
        </div>
        <div class="actions">
          ${c.status === "approved" || c.status === "blocked" ? chatBtn(c) : `
          <button class="btn btn-sm btn-found" data-approve="${c.id}">Approve &amp; start chat</button>
          <button class="btn btn-sm btn-ghost" data-reject="${c.id}">Reject</button>`}
        </div>
      </div>`),
    ...outgoing.map((c) => `
      <div class="claim">
        <div>
          <p>Your request for <b>${esc(c.itemTitle)}</b>: <span class="badge badge-inline ${c.status === "approved" ? "found" : c.status === "rejected" || c.status === "blocked" ? "lost" : "pending"}">${c.status}</span></p>
          ${c.status === "approved" ? `<p class="muted">Approved! Continue the conversation in Chats. No phone numbers or emails are shared.</p>` : ""}
        </div>
        ${c.status === "approved" || c.status === "blocked" ? `<div class="actions">${chatBtn(c)}</div>` : ""}
      </div>`)
  ];
  $("#claimsList").innerHTML = claimRows.join("") || `<div class="empty">No claim requests yet.</div>`;

  const mine = state.items.filter((i) => i.ownerUid === state.user.uid);
  $("#mineList").innerHTML = mine.map((it) => {
    const matches = it.status === "returned" ? [] : matchesFor(it);
    return `
      <div class="mine-item">
        <div class="mine-top">
          <h4><span class="badge badge-inline ${statusOf(it)}">${statusOf(it)}</span> ${esc(it.title)}</h4>
          ${it.status !== "returned" ? `<button class="btn btn-sm btn-ghost" data-returned="${it.id}">Mark as returned</button>` : ""}
        </div>
        ${matches.length ? `<div class="match-row">${matches.map(miniHTML).join("")}</div>`
          : `<p class="muted">${it.status === "returned" ? "Reunited 🎉" : "No matches yet. We'll show them here as new reports come in."}</p>`}
      </div>`;
  }).join("") || `<div class="empty">You haven't reported anything yet.</div>`;
}

function miniHTML({ item, score }) {
  return `
    <div class="mini" data-id="${item.id}">
      <div class="card-img" ${imgStyle(item)}>${item.photo ? "" : CATEGORIES[item.category] || "📦"}
        <span class="badge ${item.type}">${item.type}</span></div>
      <div class="t">${esc(item.title)}<br><span class="score">${score}% match · ${esc(item.location)}</span></div>
    </div>`;
}

function openDetail(id) {
  const it = allItems().find((i) => i.id === id);
  if (!it) return;
  const isOwner = state.user && state.user.uid === it.ownerUid;
  const matches = it.status === "returned" ? [] : matchesFor(it);
  const already = state.myClaims.find((c) => c.itemId === it.id);

  let action = "";
  if (it.demo) {
    action = `<div class="demo-hint">👋 This is a sample item. Sign in and report a real one to use claims and chat.</div>`;
  } else if (it.status === "returned") {
    action = `<p class="muted">This item has been returned to its owner.</p>`;
  } else if (isOwner) {
    action = `<button class="btn btn-ghost" data-returned="${it.id}">Mark as returned</button>`;
  } else if (already) {
    action = `<p class="muted">You already sent a request (${already.status}). Check My Reports.</p>`;
  } else {
    const verb = it.type === "found" ? "This is mine, claim it" : "I found this";
    action = `
      <div class="claim-box">
        ${it.type === "found" && it.question ? `<label class="muted">Finder asks: <b>${esc(it.question)}</b><input id="claimAnswer" maxlength="120" placeholder="Your answer"></label>` : ""}
        <textarea id="claimMsg" rows="2" maxlength="300" placeholder="${it.type === "found" ? "Describe it so the finder knows it's yours..." : "Where did you find it? Where can they collect it?"}"></textarea>
        <button class="btn ${it.type === "found" ? "btn-found" : "btn-lost"}" data-claim="${it.id}">${verb}</button>
      </div>`;
  }

  $("#detailBody").innerHTML = `
    <div class="detail">
      <div class="detail-img" ${imgStyle(it)}>${it.photo ? "" : CATEGORIES[it.category] || "📦"}</div>
      <div class="detail-info">
        <div class="modal-head"><span class="badge badge-inline ${statusOf(it)}">${statusOf(it)}</span><button class="x" data-close>&times;</button></div>
        <h3>${esc(it.title)}</h3>
        <div class="meta"><span>📍 ${esc(it.location)}</span><span>📅 ${it.type === "lost" ? "Lost" : "Found"} on ${fmtDate(it.date)}</span><span>🏷 ${esc(it.category)}</span></div>
        ${it.handover ? `<div class="handover">📦 Now kept at: <b>${esc(it.handover)}</b></div>` : ""}
        <p>${esc(it.description)}</p>
        <div class="reporter">${it.ownerPhoto ? `<img src="${esc(it.ownerPhoto)}" alt="">` : ""}<span>Reported by <b>${esc(it.ownerName)}</b> · ${timeAgo(it)}</span></div>
        ${action}
        <div class="share">
          <a class="btn btn-sm btn-wa" target="_blank" rel="noopener" href="https://wa.me/?text=${encodeURIComponent(`${it.type === "lost" ? "🔎 LOST" : "📦 FOUND"} on campus: ${it.title} (${it.location}). Can you help? ${itemLink(it.id)}`)}">Share on WhatsApp</a>
          <button class="btn btn-sm btn-ghost" data-copy="${it.id}">🔗 Copy link</button>
        </div>
      </div>
    </div>
    ${matches.length ? `<div class="matches">
      <h4>✨ Possible matches (${matches.length})</h4>
      <div class="match-row">${matches.map(miniHTML).join("")}</div>
    </div>` : ""}`;
  const dlg = $("#detailModal");
  if (!dlg.open) dlg.showModal();
}

function render() {
  renderBrowse();
  renderMine();
  updateBadge();
  if (state.user && db) syncChatListeners();
  renderChats();
  openDeepLink();
}

/* ---------- Shareable links (?item=ID) ---------- */
const itemLink = (id) => `${location.origin}${location.pathname}?item=${encodeURIComponent(id)}`;
let deepLinkId = new URLSearchParams(location.search).get("item");
function openDeepLink() {
  if (!deepLinkId || !allItems().some((i) => i.id === deepLinkId)) return;
  const id = deepLinkId;
  deepLinkId = null;
  openDetail(id);
}

/* ---------- Chats (separate section, unread dots) ---------- */
let chatId = null;
const chatListeners = {};
const chatRetries = {};
const chatMsgs = {};
const tsOf = (m) => m.createdAt?.toMillis?.() ?? Date.now();
const readKey = (id) => `cb_read_${state.user?.uid}_${id}`;
function lastRead(id) { try { return +localStorage.getItem(readKey(id)) || 0; } catch { return 0; } }
function markRead(id) { try { localStorage.setItem(readKey(id), String(Date.now())); } catch {} }
const approvedChats = () => [...state.claims, ...state.myClaims].filter((c) => c.status === "approved");
const listedChats = () => [...state.claims, ...state.myClaims].filter((c) => c.status === "approved" || c.status === "blocked");
const unreadCount = (id) => (chatMsgs[id] || []).filter((m) => m.uid !== state.user?.uid && tsOf(m) > lastRead(id)).length;
const chatVisible = () => !$("#view-chats").classList.contains("hidden") && document.visibilityState === "visible";
function chatInfo(c) {
  const item = state.items.find((i) => i.id === c.itemId);
  const iAmOwner = c.ownerUid === state.user.uid;
  return { item, other: iAmOwner ? c.claimantName : item?.ownerName || "Reporter" };
}
function fmtTime(ms) {
  const d = new Date(ms);
  return d.toDateString() === new Date().toDateString()
    ? d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })
    : d.toLocaleDateString(undefined, { day: "numeric", month: "short" });
}

function syncChatListeners() {
  const ids = new Set(approvedChats().map((c) => c.id));
  for (const id of Object.keys(chatListeners)) {
    if (!ids.has(id)) { chatListeners[id](); delete chatListeners[id]; delete chatMsgs[id]; }
  }
  for (const id of ids) {
    if (chatListeners[id]) continue;
    let first = true;
    chatListeners[id] = onSnapshot(query(collection(db, "claims", id, "messages"), orderBy("createdAt"), limitToLast(50)), (snap) => {
      const before = chatMsgs[id]?.length || 0;
      chatRetries[id] = 0;
      chatMsgs[id] = snap.docs.map((d) => d.data({ serverTimestamps: "estimate" })).sort((a, b) => tsOf(a) - tsOf(b));
      const last = chatMsgs[id].at(-1);
      if (id === chatId && chatVisible()) markRead(id);
      else if (!first && last && last.uid !== state.user.uid && chatMsgs[id].length > before) {
        toast(`💬 ${last.name}: ${last.text.slice(0, 50)}`);
      }
      first = false;
      renderChats();
    }, (err) => {
      // The listener stops after an error (e.g. it started a moment before the approval reached the server).
      // Drop it and try again a few times so new messages keep arriving without a refresh.
      delete chatListeners[id];
      chatRetries[id] = (chatRetries[id] || 0) + 1;
      if (chatRetries[id] <= 5) setTimeout(() => { if (state.user) syncChatListeners(); }, 1500 * chatRetries[id]);
      else if (id === chatId) showChatError(err);
    });
  }
}
function stopChatListeners() {
  Object.values(chatListeners).forEach((u) => u());
  for (const k of Object.keys(chatListeners)) delete chatListeners[k];
  for (const k of Object.keys(chatMsgs)) delete chatMsgs[k];
  chatId = null;
}

function renderChats() {
  const signedIn = !!state.user;
  $("#chatsSignedOut").classList.toggle("hidden", signedIn);
  $("#messenger").classList.toggle("hidden", !signedIn);
  if (!signedIn) return $("#chatBadge").classList.add("hidden");

  const chats = listedChats().map((c) => {
    const msgs = chatMsgs[c.id] || [];
    const last = msgs.at(-1);
    return { c, last, when: last ? tsOf(last) : c.createdAt?.toMillis?.() || 0, unread: unreadCount(c.id) };
  }).sort((a, b) => b.when - a.when);

  const total = chats.reduce((n, x) => n + x.unread, 0);
  $("#chatBadge").textContent = total;
  $("#chatBadge").classList.toggle("hidden", !total);

  $("#chatList").innerHTML = chats.map(({ c, last, when, unread }) => {
    const { item, other } = chatInfo(c);
    const preview = c.status === "blocked" ? "🚫 Blocked" : last ? `${last.uid === state.user.uid ? "You: " : ""}${last.text}` : "Say hi 👋";
    return `
      <button class="chat-row ${c.id === chatId ? "active" : ""} ${unread ? "unread" : ""} ${c.status === "blocked" ? "blocked" : ""}" data-open-chat="${c.id}">
        <span class="thumb" ${item ? imgStyle(item) : ""}>${item?.photo ? "" : CATEGORIES[item?.category] || "📦"}</span>
        <span class="cr-mid"><b>${esc(c.itemTitle)}</b><small>${esc(other)}</small><em>${esc(preview)}</em></span>
        <span class="cr-end"><small>${when ? fmtTime(when) : ""}</small>${unread ? `<i class="dot-count">${unread}</i>` : ""}</span>
      </button>`;
  }).join("") || `<div class="chat-list-empty">No chats yet.<br>A chat opens when a claim is approved.</div>`;

  renderChatWindow();
}

function renderChatWindow() {
  const c = listedChats().find((x) => x.id === chatId);
  $("#chatPlaceholder").classList.toggle("hidden", !!c);
  $("#chatBox").classList.toggle("hidden", !c);
  $("#messenger").classList.toggle("open-chat", !!c);
  if (!c) return;
  const { item, other } = chatInfo(c);
  $("#chatTitle").textContent = c.itemTitle;
  $("#chatSub").textContent = `with ${other}`;
  const thumb = $("#chatThumb");
  thumb.style.backgroundImage = item?.photo ? `url("${item.photo}")` : "";
  thumb.textContent = item?.photo ? "" : CATEGORIES[item?.category] || "📦";
  const blocked = c.status === "blocked";
  const iBlocked = blocked && c.blockedBy === state.user.uid;
  const blockBtn = $("#chatBlock");
  blockBtn.classList.toggle("hidden", blocked && !iBlocked);
  blockBtn.textContent = iBlocked ? "Unblock" : "🚫 Block";
  $("#chatInput").disabled = blocked;
  $("#chatForm button").disabled = blocked;
  $("#chatInput").placeholder = blocked ? "Chat is blocked" : "Type a message...";
  if (blocked) {
    $("#chatMsgs").innerHTML = `<div class="chat-blocked">🚫 <b>${iBlocked ? `You blocked ${esc(other)}` : "This chat is no longer available"}</b>
      <p>${iBlocked ? "They can't message you or send new claims on your items. You can unblock them any time." : "The other person has closed this conversation."}</p></div>`;
    return;
  }
  const box = $("#chatMsgs");
  const atBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 80;
  const msgs = chatMsgs[c.id] || [];
  box.innerHTML = msgs.length ? msgs.map((m) => `
    <div class="bubble ${m.uid === state.user.uid ? "me" : ""}">
      <span>${esc(m.text)}</span><small>${m.uid === state.user.uid ? "You" : esc(m.name)} · ${fmtTime(tsOf(m))}</small>
    </div>`).join("")
    : `<div class="chat-empty">👋 Say hi and agree on where to meet.<div class="quick">
        <button type="button" data-quick="Hi! Where can we meet to hand it over?">Where can we meet?</button>
        <button type="button" data-quick="I'm near the library now. Can you come?">I'm at the library</button>
        <button type="button" data-quick="Thank you so much for helping! 🙏">Thank you! 🙏</button></div></div>`;
  const lastMine = msgs.at(-1)?.uid === state.user.uid;
  if (atBottom || lastMine || box.dataset.for !== c.id) box.scrollTop = box.scrollHeight;
  box.dataset.for = c.id;
}

function openChat(id) {
  chatId = id;
  showView("chats");
  markRead(id);
  renderChats();
  setTimeout(() => $("#chatInput").focus(), 50);
}
function showChatError(err) {
  const rules = err.code === "permission-denied";
  $("#chatMsgs").innerHTML = `<div class="chat-error">
    <b>⚠️ Chat is blocked by Firebase (${esc(err.code || err.message)})</b>
    <p>${rules
      ? "The database security rules don't allow chat yet. In Firebase Console open <b>Firestore Database → Rules</b>, paste the latest <b>firestore.rules</b> from the project folder and click <b>Publish</b>. Then reopen this chat."
      : "Check your internet connection and try again."}</p></div>`;
}
async function sendChat(text) {
  text = text.trim();
  if (!text || !chatId) return;
  $("#chatInput").value = "";
  try {
    await addDoc(collection(db, "claims", chatId, "messages"), {
      uid: state.user.uid, name: state.user.displayName || "Student", text, createdAt: serverTimestamp()
    });
    markRead(chatId);
  } catch (err) {
    showChatError(err);
  }
}
$("#chatForm").addEventListener("submit", (e) => { e.preventDefault(); sendChat($("#chatInput").value); });
$("#chatBack").addEventListener("click", () => { chatId = null; renderChats(); });
const otherUid = (c) => (c.ownerUid === state.user.uid ? c.claimantUid : c.ownerUid);
async function toggleBlock(id) {
  const c = listedChats().find((x) => x.id === id);
  if (!c) return;
  const { other } = chatInfo(c);
  const blockId = `${state.user.uid}_${otherUid(c)}`;
  try {
    if (c.status === "blocked") {
      if (c.blockedBy !== state.user.uid) return toast("Only the person who blocked can unblock");
      await updateDoc(doc(db, "claims", c.id), { status: "approved", blockedBy: "" });
      await deleteDoc(doc(db, "blocks", blockId)).catch(() => {});
      toast(`✅ ${other} is unblocked. You can chat again`);
    } else {
      if (!confirm(`Block ${other}?\n\nThey won't be able to chat with you or send new claims on your items. You can unblock later.`)) return;
      await updateDoc(doc(db, "claims", c.id), { status: "blocked", blockedBy: state.user.uid });
      await setDoc(doc(db, "blocks", blockId), { by: state.user.uid, user: otherUid(c), createdAt: serverTimestamp() });
      toast(`🚫 ${other} is blocked`);
    }
  } catch (err) {
    toast(err.code === "permission-denied"
      ? "Blocked by Firebase rules: publish the latest firestore.rules in Firebase Console"
      : "Couldn't update block: " + err.code);
  }
}
$("#chatBlock").addEventListener("click", () => toggleBlock(chatId));
document.addEventListener("visibilitychange", () => { if (chatId && chatVisible()) { markRead(chatId); renderChats(); } });

/* ---------- Auth ---------- */
async function login() {
  if (!configured) return toast("Configure Firebase first (see README)");
  try {
    await signInWithPopup(auth, new GoogleAuthProvider());
  } catch (e) {
    toast("Sign-in failed: " + e.code);
  }
}

let claimUnsubs = [];
function listenClaims(uid) {
  claimUnsubs.forEach((u) => u());
  claimUnsubs = [];
  state.claims = [];
  state.myClaims = [];
  stopChatListeners();
  if (!uid) return;
  claimUnsubs.push(onSnapshot(query(collection(db, "claims"), where("ownerUid", "==", uid)), (snap) => {
    state.claims = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    render();
  }, (err) => toast("Could not load claims: " + err.code)));
  claimUnsubs.push(onSnapshot(query(collection(db, "claims"), where("claimantUid", "==", uid)), (snap) => {
    state.myClaims = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    render();
  }, (err) => toast("Could not load your requests: " + err.code)));
}

if (configured) {
  onAuthStateChanged(auth, (user) => {
    state.user = user;
    $("#loginBtn").classList.toggle("hidden", !!user);
    $("#userChip").classList.toggle("hidden", !user);
    if (user) $("#userAvatar").src = user.photoURL || "";
    listenClaims(user?.uid);
    render();
  });

  onSnapshot(query(collection(db, "items"), orderBy("createdAt", "desc")), (snap) => {
    state.items = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    render();
  }, (err) => toast("Could not load items: " + err.code));
}

/* ---------- Image compression (stored inline in Firestore, no Storage bucket needed) ---------- */
function compressImage(file, max = 800) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement("canvas");
      c.width = Math.round(img.width * scale);
      c.height = Math.round(img.height * scale);
      c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
      let q = 0.75, out = c.toDataURL("image/jpeg", q);
      while (out.length > 700000 && q > 0.3) { q -= 0.1; out = c.toDataURL("image/jpeg", q); }
      URL.revokeObjectURL(img.src);
      resolve(out);
    };
    img.onerror = reject;
    img.src = URL.createObjectURL(file);
  });
}

/* ---------- Actions ---------- */
async function submitReport(e) {
  e.preventDefault();
  if (!requireLogin()) return;
  const f = e.target;
  const data = Object.fromEntries(new FormData(f));
  const btn = $("#submitReport");
  btn.disabled = true;
  btn.textContent = "Posting...";
  try {
    const file = $("#photoInput").files[0];
    const photo = file ? await compressImage(file) : "";
    const ref = await addDoc(collection(db, "items"), {
      type: data.type,
      title: data.title.trim(),
      category: data.category,
      location: data.location,
      date: data.date,
      description: data.description.trim(),
      question: data.type === "found" ? (data.question || "").trim() : "",
      handover: data.type === "found" ? data.handover || "" : "",
      photo,
      status: "open",
      ownerUid: state.user.uid,
      ownerName: state.user.displayName || "Student",
      ownerPhoto: state.user.photoURL || "",
      createdAt: serverTimestamp()
    });
    f.reset();
    resetReportForm();
    $("#reportModal").close();
    toast("Report posted. We'll look for matches!");
    const newItem = { id: ref.id, ...data, status: "open", ownerUid: state.user.uid };
    const m = matchesFor(newItem).length;
    if (m) setTimeout(() => toast(`✨ ${m} possible match${m > 1 ? "es" : ""} found. Check My Reports`), 1200);
  } catch (err) {
    toast("Failed to post: " + (err.code || err.message));
  } finally {
    btn.disabled = false;
    btn.textContent = "Post report";
  }
}

async function sendClaim(itemId) {
  if (!requireLogin()) return;
  const it = state.items.find((i) => i.id === itemId);
  const message = $("#claimMsg").value.trim();
  if (!message) return toast("Add a short message first");
  try {
    await addDoc(collection(db, "claims"), {
      itemId, itemTitle: it.title, itemType: it.type, ownerUid: it.ownerUid,
      claimantUid: state.user.uid, claimantName: state.user.displayName || "Student",
      message, answer: $("#claimAnswer")?.value.trim() || "",
      status: "pending", createdAt: serverTimestamp()
    });
    $("#detailModal").close();
    toast("Request sent. You'll see the reply in My Reports");
  } catch (err) {
    toast(err.code === "permission-denied" ? "🚫 You can't send a request to this person" : "Failed: " + err.code);
  }
}

async function decideClaim(id, approve) {
  try {
    await updateDoc(doc(db, "claims", id), { status: approve ? "approved" : "rejected" });
    if (approve) {
      toast("Approved. Your private chat is open 💬");
      openChat(id);
    } else {
      toast("Request rejected");
    }
  } catch (err) {
    toast("Failed: " + err.code);
  }
}

async function markReturned(id) {
  try {
    await updateDoc(doc(db, "items", id), { status: "returned" });
    if ($("#detailModal").open) $("#detailModal").close();
    toast("Marked as returned 🎉");
  } catch (err) {
    toast("Failed: " + err.code);
  }
}

/* ---------- Form setup ---------- */
function fillSelect(sel, values, keepFirst = true) {
  sel.innerHTML = (keepFirst ? sel.innerHTML : "") + values.map((v) => `<option>${esc(v)}</option>`).join("");
}
fillSelect($("#categoryFilter"), Object.keys(CATEGORIES));
fillSelect($("#locationFilter"), LOCATIONS);
fillSelect($("#formCategory"), Object.keys(CATEGORIES), false);
fillSelect($("#formLocation"), LOCATIONS, false);

function resetReportForm() {
  const now = new Date();
  $("#formDate").value = new Date(now - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  $("#formDate").max = $("#formDate").value;
  $("#photoPreview").classList.add("hidden");
  $$(".found-only").forEach((el) => el.classList.add("hidden"));
}
resetReportForm();

/* ---------- Events ---------- */
$("#loginBtn").onclick = login;
$("#logoutBtn").onclick = () => signOut(auth);
$("#reportBtn").onclick = () => { if (requireLogin()) $("#reportModal").showModal(); };
$("#reportForm").addEventListener("submit", submitReport);
$$("input[name=type]").forEach((r) => r.addEventListener("change", () =>
  $$(".found-only").forEach((el) => el.classList.toggle("hidden", $("input[name=type]:checked").value !== "found"))));
$("#photoInput").addEventListener("change", (e) => {
  const file = e.target.files[0];
  const p = $("#photoPreview");
  if (file) { p.src = URL.createObjectURL(file); p.classList.remove("hidden"); } else p.classList.add("hidden");
});

function goToResults() {
  showView("browse");
  $("#listTitle").scrollIntoView({ behavior: "smooth", block: "start" });
}
$("#searchInput").addEventListener("input", (e) => { state.filters.q = e.target.value; renderBrowse(); });
$("#searchInput").addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); goToResults(); } });
$("#searchBtn").addEventListener("click", () => { state.filters.q = $("#searchInput").value; renderBrowse(); goToResults(); });
$("#categoryFilter").addEventListener("change", (e) => { state.filters.category = e.target.value; renderBrowse(); });
$("#locationFilter").addEventListener("change", (e) => { state.filters.location = e.target.value; renderBrowse(); });
$$("#typeChips .chip").forEach((c) => c.addEventListener("click", () => {
  $$("#typeChips .chip").forEach((x) => x.classList.remove("active"));
  c.classList.add("active");
  state.filters.type = c.dataset.type;
  renderBrowse();
}));

function showView(v) {
  $$(".view").forEach((s) => s.classList.add("hidden"));
  $(`#view-${v}`).classList.remove("hidden");
  $$(".nav-link").forEach((n) => n.classList.toggle("active", n.dataset.view === v));
  if (v === "chats" && chatId) { markRead(chatId); renderChats(); }
}
$$("[data-view]").forEach((b) => b.addEventListener("click", (e) => { e.preventDefault(); showView(b.dataset.view); }));

// Delegated clicks (cards, modals, claim actions)
document.addEventListener("click", (e) => {
  const t = e.target;
  if (t.closest("[data-close]")) return t.closest("dialog").close();
  if (t.matches("dialog")) return t.close(); // click on backdrop
  const claimBtn = t.closest("[data-claim]");
  if (claimBtn) return sendClaim(claimBtn.dataset.claim);
  const ret = t.closest("[data-returned]");
  if (ret) return markReturned(ret.dataset.returned);
  const ap = t.closest("[data-approve]");
  if (ap) return decideClaim(ap.dataset.approve, true);
  const rj = t.closest("[data-reject]");
  if (rj) return decideClaim(rj.dataset.reject, false);
  const bl = t.closest("[data-block]");
  if (bl) return toggleBlock(bl.dataset.block);
  const ch = t.closest("[data-chat]");
  if (ch) return openChat(ch.dataset.chat);
  const oc = t.closest("[data-open-chat]");
  if (oc) return openChat(oc.dataset.openChat);
  const qk = t.closest("[data-quick]");
  if (qk) return sendChat(qk.dataset.quick);
  const cp = t.closest("[data-copy]");
  if (cp) {
    navigator.clipboard?.writeText(itemLink(cp.dataset.copy)).then(() => toast("🔗 Link copied. Paste it in your class group"), () => toast(itemLink(cp.dataset.copy)));
    return;
  }
  const card = t.closest(".card, .mini");
  if (card) return openDetail(card.dataset.id);
});

/* ---------- Dark mode ---------- */
function setTheme(t) {
  document.documentElement.dataset.theme = t;
  $("#themeBtn").textContent = t === "dark" ? "☀️" : "🌙";
  try { localStorage.setItem("theme", t); } catch {}
}
let savedTheme = "light";
try { savedTheme = localStorage.getItem("theme") || (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light"); } catch {}
setTheme(savedTheme);
$("#themeBtn").onclick = () => setTheme(document.documentElement.dataset.theme === "dark" ? "light" : "dark");

/* ---------- Category tiles + first paint ---------- */
$("#catTiles").innerHTML = Object.entries(CATEGORIES)
  .map(([name, ico]) => `<button class="cat" data-cat="${esc(name)}"><span>${ico}</span>${esc(name)}</button>`).join("");
$$(".cat").forEach((c) => c.addEventListener("click", () => {
  const next = state.filters.category === c.dataset.cat ? "" : c.dataset.cat;
  state.filters.category = next;
  $("#categoryFilter").value = next;
  renderBrowse();
  $("#listTitle").scrollIntoView({ behavior: "smooth", block: "start" });
}));
$("#ctaBtn").onclick = () => {
  if (!requireLogin()) return;
  $("input[name=type][value=found]").click();
  $("#reportModal").showModal();
};
render();
