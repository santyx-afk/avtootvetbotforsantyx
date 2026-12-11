const state = {
  categories: [], plans: [], settings: null, orders: [], inventory: [],
  banners: [], promos: [], reviews: [], faq: [], users: [], leads: [],
  referrals: [], referralMeta: null, bundleItems: [],
  ordersTotal: 0,
  usersShown: 100,
};

// Jadvallar innerHTML orqali chiziladi, ma'lumotning bir qismi esa
// foydalanuvchi kiritgan matn (Telegram ismi/username, sharh, lead, izoh).
// Escape qilinmasa admin panelda saqlangan XSS bo'ladi: mijoz o'z Telegram
// ismiga <img onerror=...> yozib qo'ysa, admin sahifani ochganda skript
// admin sessiyasi ichida ishga tushadi. Har bir dinamik qiymat shu funksiyadan
// o'tishi SHART.
const ESC_MAP = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => ESC_MAP[ch]);
}

function money(value) {
  return Number(value || 0).toLocaleString('uz-UZ');
}

// Sana: bo'sh bo'lsa "—", noto'g'ri bo'lsa xom qiymat (escape qilingan holda).
function dt(value) {
  if (!value) return '—';
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? esc(value) : d.toLocaleString('uz-UZ');
}

// Batafsil oynalardagi bitta "yorliq + qiymat" kartochkasi.
function cell(label, value) {
  return `<div class="detail-cell"><span class="k">${esc(label)}</span><span class="v">${esc(value ?? '—')}</span></div>`;
}

// Foydalanuvchini ko'rsatish uchun qulay yorliq: @username yoki ism yoki ID.
function userLabel(u = {}) {
  if (u.username) return `@${u.username}`;
  if (u.full_name) return u.full_name;
  return String(u.telegram_id ?? '—');
}

// Bosiladigan foydalanuvchi havolasi: har qanday jadvalda ID/ism ustiga
// bosilsa foydalanuvchi kartochkasi ochiladi (hujjat darajasidagi handler).
function userLinkHtml(id, label) {
  if (!id) return '—';
  return `<a href="#" class="user-link" data-id="${esc(id)}" title="Foydalanuvchi kartochkasi">${esc(label ?? id)}</a>`;
}

// cell() kabi, lekin qiymat tayyor (xavfsiz) HTML — havola qo'yish uchun.
function cellHtml(label, html) {
  return `<div class="detail-cell"><span class="k">${esc(label)}</span><span class="v">${html}</span></div>`;
}

const views = {
  dashboard: document.getElementById('dashboardView'),
  categories: document.getElementById('categoriesView'),
  plans: document.getElementById('plansView'),
  orders: document.getElementById('ordersView'),
  inventory: document.getElementById('inventoryView'),
  banners: document.getElementById('bannersView'),
  promos: document.getElementById('promosView'),
  reviews: document.getElementById('reviewsView'),
  faq: document.getElementById('faqView'),
  users: document.getElementById('usersView'),
  leads: document.getElementById('leadsView'),
  support: document.getElementById('supportView'),
  referrals: document.getElementById('referralsView'),
  subscriptions: document.getElementById('subscriptionsView'),
  wallet: document.getElementById('walletView'),
  audit: document.getElementById('auditView'),
  messages: document.getElementById('messagesView'),
  settings: document.getElementById('settingsView'),
  help: document.getElementById('helpView'),
};

async function api(url, options = {}) {
  const response = await fetch(`/api/${url}`, {
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    ...options,
  });
  const text = await response.text();
  let data = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    // Server JSON emas javob qaytardi (masalan timeout/gateway HTML sahifasi)
    if (!response.ok) throw new Error(`Server xatosi (${response.status})`);
    // OK bo'lsa-yu JSON bo'lmasa — bo'sh obyekt bilan davom etamiz
  }
  if (!response.ok) throw new Error(data.error || 'So\'rovda xatolik');
  return data;
}

async function uploadImage(file) {
  const form = new FormData();
  form.append('file', file);
  const response = await fetch('/api/admin-upload', { method: 'POST', body: form });
  const data = await response.json();
  if (!response.ok || !data.ok) throw new Error(data.error || 'Yuklash xatosi');
  return data.url;
}

function switchView(name) {
  document.querySelectorAll('.nav-link').forEach((button) => button.classList.toggle('active', button.dataset.view === name));
  Object.entries(views).forEach(([key, element]) => {
    if (element) element.hidden = key !== name;
  });
}

function renderStats(stats) {
  const cards = [
    ['Sotuv (tovar qiymati)', `${money(stats.sales)} UZS`],
    ['Kartaga tushgan', `${money(stats.cardIncome)} UZS`],
    ['Balansdan to\'langan', `${money(stats.balancePaid)} UZS`],
    ['O\'rtacha chek', `${money(stats.avgCheck)} UZS`],
    ['To\'langan buyurtmalar', stats.funnel?.orders_paid ?? 0],
    ['Xaridorlar / takroriy', `${stats.uniqueBuyers ?? 0} / ${stats.repeatBuyers ?? 0}`],
    ['Konversiya (yaratilgan → to\'langan)', `${stats.conversion ?? 0}%`],
    ['Yangi foydalanuvchilar (raqamli)', `${stats.newUsers ?? 0} (${stats.newUsersWithPhone ?? 0})`],
    ['Foydalanuvchilar (raqam bergan)', stats.totalUsers],
    ['Raqam bermaganlar', stats.usersWithoutPhone ?? 0],
    ['Referallar', stats.totalReferrals || 0],
    ['Referal bonuslari', `${money(stats.referralBonusTotal)} UZS`],
  ];
  // Sof foyda — server faqat egasiga yuboradi (operator uchun profit = null)
  const p = stats.profit;
  if (p) {
    cards.splice(1, 0,
      ['Tannarx', `${money(p.cost)} UZS`],
      ['Sof foyda (marja)', `${money(p.profit)} UZS (${p.margin}%)`]);
  }
  document.getElementById('statsCards').innerHTML = cards.map(([label, value]) => `<div class="card"><h3>${esc(label)}</h3><strong>${esc(value ?? 0)}</strong></div>`).join('');
  const label = document.getElementById('dashRangeLabel');
  if (label && stats.range) label.textContent = `${stats.range.from} — ${stats.range.to} (Toshkent)`;

  // Hozir kutib turganlar (oraliqqa bog'liq emas)
  const pending = document.getElementById('pendingCards');
  if (pending) {
    pending.innerHTML = [
      ['⏳ To\'lov kutilmoqda', stats.waitingPaymentCount],
      ['🧾 Chek tekshirilmoqda', stats.paymentUploadedCount],
      ['🖐 Qo\'lda ulash kerak', stats.manualRequiredCount],
      ['📭 Zaxira kutilmoqda', stats.waitingStockCount],
    ].map(([l, v]) => `<div class="card"><h3>${esc(l)}</h3><strong>${esc(v ?? 0)}</strong></div>`).join('');
  }

  // Voronka: yaratilgan → to'langan → yetkazilgan (kenglik ulushga qarab)
  const f = stats.funnel || {};
  const funnelRoot = document.getElementById('funnel');
  if (funnelRoot) {
    const steps = [
      ['Yangi foydalanuvchi', f.new_users || 0],
      ['Raqam bergan', f.new_users_phone || 0],
      ['Buyurtma yaratdi', f.orders_created || 0],
      ['To\'ladi', f.orders_paid || 0],
      ['Yetkazildi', f.orders_delivered || 0],
    ];
    const max = Math.max(1, ...steps.map((s) => s[1]));
    funnelRoot.innerHTML = steps.map(([l, v], i) => {
      const prev = i > 0 ? steps[i - 1][1] : 0;
      const pct = i > 0 && prev ? Math.round((v / prev) * 100) : null;
      return `<div class="funnel-row"><span class="funnel-label">${esc(l)}</span><div class="funnel-bar" style="width:${Math.max(4, Math.round((v / max) * 100))}%"></div><span class="funnel-val">${esc(v)}${pct !== null ? ` <small>(${pct}%)</small>` : ''}</span></div>`;
    }).join('') + `<p class="hint">Muddati o'tgan: ${esc(f.orders_expired || 0)} · Rad/bekor: ${esc(f.orders_rejected || 0)} · Hali kutilmoqda: ${esc(f.orders_waiting || 0)} · Balans to'ldirish: ${esc(f.topups_paid || 0)}</p>`;
  }
  // API qisman javob qaytarsa ham dashboard qulamasin — har bir ro'yxat guard bilan.
  const list = (rows, fn) => (Array.isArray(rows) ? rows : []).map(fn).join('') || '<li>Ma\'lumot yo\'q</li>';
  document.getElementById('topCategories').innerHTML = list(stats.mostViewedCategories, (item) => `<li>${esc(item.name)}: ${esc(item.total)}</li>`);
  document.getElementById('topPlans').innerHTML = list(stats.mostViewedPlans, (item) => `<li>${esc(item.name)}: ${esc(item.total)}</li>`);
  document.getElementById('topPayments').innerHTML = list(stats.mostPaymentClicks, (item) => `<li>${esc(item.name)}: ${esc(item.total)}</li>`);
  document.getElementById('eventLogs').innerHTML = list(stats.eventLogs, (item) => `<li><strong>${esc(item.event_type)}</strong> — ${dt(item.created_at)}</li>`);

  renderPlanProfit(p);
  renderSources(stats.sources);

  // Revenue chart
  if (typeof Chart !== 'undefined' && stats.dailyRevenue) {
    renderRevenueChart(stats.dailyRevenue, Boolean(p));
  }
}

// Trafik manbalari jadvali.
//
// Nima uchun "foydalanuvchi" va "buyurtma" ustunlari alohida: oraliqda
// ro'yxatdan o'tganlar va oraliqda buyurtma qilganlar — ikki xil to'plam.
// Martda kelgan mijoz aprelda xarid qilsa, aprel hisobotida buyurtmasi
// ko'rinadi, "yangi" ustunida esa yo'q. Shu sababli konversiya 100% dan
// oshishi mumkin — bu xato emas.
function renderSources(sources) {
  const card = document.getElementById('sourcesCard');
  if (!card) return;
  const rows = Array.isArray(sources?.rows) ? sources.rows : [];
  const hint = document.getElementById('sourcesHint');
  if (hint) {
    const t = sources?.totals;
    hint.textContent = rows.length
      ? `Manbasi aniq: ${t?.known ?? 0} / ${t?.users ?? 0} yangi foydalanuvchi. Havola generatori pastda — har bir reklamaga alohida kod bering.`
      : 'Hali ma\'lumot yo\'q. Manba o\'lchash uchun migratsiyani ishga tushiring va reklamada ?start=src_… havolalarini ishlatishni boshlang.';
  }
  const table = (list, emptyText) => (list.length
    ? `<table><thead><tr><th>Manba</th><th>Yangi</th><th>Buyurtma</th><th>To'landi</th><th>Tushum</th><th>O'rtacha chek</th><th>Konversiya</th></tr></thead><tbody>${list.map((r) => `
      <tr>
        <td>${esc(r.label)}${r.slug ? ` <small class="hint">${esc(r.slug)}</small>` : ''}</td>
        <td>${esc(r.users)}</td>
        <td>${esc(r.ordersCreated)}</td>
        <td>${esc(r.ordersPaid)}</td>
        <td>${money(r.revenue)}</td>
        <td>${money(r.avgCheck)}</td>
        <td>${r.conversion === null ? '—' : `${esc(r.conversion)}%`}</td>
      </tr>`).join('')}</tbody></table>`
    : `<p class="hint">${esc(emptyText)}</p>`);

  document.getElementById('sourcesList').innerHTML = table(rows, 'Ma\'lumot yo\'q');
  const reelsRoot = document.getElementById('reelsList');
  if (reelsRoot) reelsRoot.innerHTML = table(Array.isArray(sources?.reels) ? sources.reels : [], 'Reels manbasidan hali kirish bo\'lmagan');
}

// Havola generatori: bitta manba kodidan bot va sayt havolalarini yasaydi.
// Reels kodi bot payload'i sifatida o'zi ketadi (?start=reels_01), qolganlari
// `src_` prefiksi bilan — aks holda bot uni ichki buyruq deb o'qishi mumkin.
function initSourceLinkGenerator() {
  const button = document.getElementById('srcGenButton');
  if (!button) return;
  const out = document.getElementById('srcGenOut');
  const build = () => {
    const slug = String(document.getElementById('srcGenSlug').value || '')
      .trim().toLowerCase().replace(/[^a-z0-9_-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40);
    if (!slug) {
      out.innerHTML = '<p class="hint">Manba kodini kiriting (masalan: reels_01).</p>';
      return;
    }
    const bot = String(document.getElementById('srcGenBot').value || 'santyxnarxbot').replace(/^@/, '').trim();
    const site = String(document.getElementById('srcGenSite').value || 'https://santyx.uz').replace(/\/+$/, '').trim();
    const payload = /^reels_\d+$/.test(slug) ? slug : `src_${slug}`;
    const links = [
      ['Bot (Telegram)', `https://t.me/${bot}?start=${payload}`],
      ['Mini App', `https://t.me/${bot}/app?startapp=${payload}`],
      ['Sayt', `${site}/?src=${slug}`],
    ];
    out.innerHTML = `<table><tbody>${links.map(([l, u]) => `<tr><td>${esc(l)}</td><td><code>${esc(u)}</code></td></tr>`).join('')}</tbody></table>`
      + '<p class="hint">Havolani nusxalab reklamada ishlatasiz. Kod birinchi teginish bo\'yicha yoziladi — mijoz keyin boshqa havola bilan kelsa ham manba o\'zgarmaydi.</p>';
  };
  button.addEventListener('click', build);
  document.getElementById('srcGenSlug').addEventListener('keydown', (event) => {
    if (event.key === 'Enter') build();
  });
}

// Rejalar kesimida foyda. Tannarxi kiritilmagan rejalar alohida belgilanadi —
// ularning foydasi oshirib ko'rsatilgan (tannarx 0 deb olingan).
function renderPlanProfit(p) {
  const card = document.getElementById('planProfitCard');
  if (!card) return;
  card.hidden = !p;
  if (!p) return;
  const rows = p.plansProfit || [];
  document.getElementById('planProfitHint').textContent = p.missingCostSales
    ? `⚠️ ${p.missingCostSales} ta sotilgan donaning tannarxi kiritilmagan — ular 0 deb hisoblandi, foyda haqiqatdan ko'p ko'rinadi. Tannarxni "Rejalar" bo'limida kiriting.`
    : 'Foyda = sotuv (chegirmadan keyin) − tannarx. Tannarx "Rejalar" bo\'limida kiritiladi.';
  document.getElementById('planProfitList').innerHTML = rows.length
    ? `<table><thead><tr><th>Reja</th><th>Sotildi</th><th>Sotuv</th><th>Tannarx</th><th>Foyda</th><th>Marja</th></tr></thead><tbody>${rows.map((r) => `
      <tr>
        <td>${esc(r.name)}${r.hasCost ? '' : ' <span class="badge" title="Tannarx kiritilmagan">tannarx yo\'q</span>'}</td>
        <td>${esc(r.sold)}</td>
        <td>${money(r.revenue)}</td>
        <td>${money(r.cost)}</td>
        <td${r.profit < 0 ? ' style="color:var(--danger)"' : ''}>${money(r.profit)}</td>
        <td>${r.revenue > 0 ? Math.round((r.profit / r.revenue) * 100) : 0}%</td>
      </tr>`).join('')}</tbody></table>`
    : '<p class="detail-empty">Bu oraliqda to\'langan xarid yo\'q.</p>';
}

let revenueChartInstance = null;
function renderRevenueChart(dailyRevenue, withProfit = false) {
  const ctx = document.getElementById('revenueChart');
  if (!ctx) return;
  if (revenueChartInstance) revenueChartInstance.destroy();
  const labels = dailyRevenue.map((d) => d.date);
  const data = dailyRevenue.map((d) => d.revenue);
  const datasets = [{ label: 'Tushum (UZS)', data, backgroundColor: '#2563eb', borderRadius: 8 }];
  if (withProfit) {
    datasets.push({ label: 'Sof foyda (UZS)', data: dailyRevenue.map((d) => d.profit || 0), backgroundColor: '#16a34a', borderRadius: 8 });
  }
  revenueChartInstance = new Chart(ctx, {
    type: 'bar',
    data: { labels, datasets },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: { legend: { display: withProfit } },
      scales: { y: { beginAtZero: true } },
    },
  });
}

function exportCsv(filename, rows) {
  const csv = rows.map((r) => r.map((c) => `"${String(c || '').replace(/"/g, '""')}"`).join(',')).join('\n');
  const blob = new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename; a.click();
  URL.revokeObjectURL(url);
}

function renderCategories() {
  const root = document.getElementById('categoriesList');
  root.innerHTML = `<table><thead><tr><th>Nomi</th><th>Slug</th><th>Tartib</th><th>Holat</th><th></th></tr></thead><tbody>${state.categories.map((item) => `
    <tr>
      <td>${esc(item.name)}</td>
      <td>${esc(item.slug)}</td>
      <td>${esc(item.sort_order)}</td>
      <td><span class="badge">${item.is_active ? 'Faol' : 'NoFaol'}</span></td>
      <td>
        <button class="ghost edit-category" data-id="${item.id}">Edit</button>
        <button class="ghost danger delete-item" data-type="category" data-id="${item.id}">Delete</button>
      </td>
    </tr>`).join('')}</tbody></table>`;
  const categorySelect = document.getElementById('planCategoryId');
  categorySelect.innerHTML = state.categories.map((item) => `<option value="${esc(item.id)}">${esc(item.name)}</option>`).join('');
}

// Tannarx va marja (foyda / narx). Tannarx kiritilmagan bo'lsa — eslatma.
function costCell(plan) {
  if (plan.cost_price == null || plan.cost_price === '') return '<span class="hint">kiritilmagan</span>';
  const price = Number(plan.price || 0);
  const cost = Number(plan.cost_price);
  const margin = price > 0 ? Math.round(((price - cost) / price) * 100) : 0;
  return `${money(cost)} <span class="badge"${margin < 0 ? ' style="color:var(--danger)"' : ''}>${margin}%</span>`;
}

function renderPlans() {
  const root = document.getElementById('plansList');
  root.innerHTML = `<table><thead><tr><th>Nomi</th><th>Plan ID</th><th>Sahifa</th><th>Kategoriya</th><th>Narx</th><th>Tannarx / marja</th><th>Rasm</th><th>Tartib</th><th></th></tr></thead><tbody>${state.plans.map((item) => `
    <tr>
      <td>${esc(item.name)}${item.is_popular ? ' ⭐' : ''}</td>
      <td><code class="copy-id" data-id="${esc(item.id)}" title="Nusxalash uchun bosing">${esc(item.id)}</code></td>
      <td>${item.slug ? `<a href="/obuna/${esc(item.slug)}" target="_blank" rel="noopener">/${esc(item.slug)}</a>` : '<span class="hint">yo\'q</span>'}</td>
      <td>${esc(state.categories.find((category) => category.id === item.category_id)?.name || '-')}</td>
      <td>${money(item.price)} ${esc(item.currency)}</td>
      <td>${costCell(item)}</td>
      <td>${item.image_url ? '<span class="badge">✓</span>' : '-'}</td>
      <td>${esc(item.sort_order)}</td>
      <td>
        <button class="ghost edit-plan" data-id="${item.id}">Edit</button>
        <button class="ghost danger delete-item" data-type="plan" data-id="${item.id}">Delete</button>
      </td>
    </tr>`).join('')}</tbody></table>`;
  const parentSelect = document.getElementById('planParentPlanId');
  const planOptions = state.plans.map((item) => `<option value="${esc(item.id)}">${esc(item.name)}</option>`).join('');
  parentSelect.innerHTML = `<option value="">Yo'q</option>${state.plans.filter((item) => !item.parent_plan_id).map((item) => `<option value="${esc(item.id)}">${esc(item.name)}</option>`).join('')}`;
  document.getElementById('inventoryPlanId').innerHTML = planOptions;
  document.getElementById('inventoryPlanIdCreate').innerHTML = planOptions;
  const bulkPlan = document.getElementById('bulkPlanId');
  if (bulkPlan) bulkPlan.innerHTML = planOptions;
  // Promokod formasidagi "qaysi tovarlarga" ro'yxati ham shu yerdan to'ladi.
  const promoPlans = document.getElementById('promoPlanIds');
  if (promoPlans) {
    const selected = new Set([...promoPlans.selectedOptions].map((o) => o.value));
    promoPlans.innerHTML = planOptions;
    [...promoPlans.options].forEach((o) => { o.selected = selected.has(o.value); });
  }
}

// Plan ID ustunidagi kodni bosganda nusxalanadi — inventar qo'shishda qo'l keladi.
document.getElementById('plansList')?.addEventListener('click', (event) => {
  const code = event.target.closest('.copy-id');
  if (!code) return;
  navigator.clipboard?.writeText(code.dataset.id).then(() => {
    const old = code.textContent;
    code.textContent = 'Nusxalandi ✓';
    setTimeout(() => { code.textContent = old; }, 1200);
  }).catch(() => {});
});

function fillCategoryForm(item = {}) {
  document.getElementById('categoryId').value = item.id || '';
  document.getElementById('categoryName').value = item.name || '';
  document.getElementById('categorySlug').value = item.slug || '';
  document.getElementById('categoryButtonLabel').value = item.button_label || '';
  document.getElementById('categorySortOrder').value = item.sort_order || 1;
  document.getElementById('categoryDescription').value = item.description || '';
  document.getElementById('categoryIsActive').checked = item.is_active ?? true;
  document.getElementById('categoryFormTitle').textContent = item.id ? 'Kategoriyani tahrirlash' : 'Kategoriya qo\'shish';
}

// ---- To'plam tarkibi muharriri ----
//
// Qatorlar DOM da saqlanadi (alohida holat obyekti emas): forma baribir
// saqlashda to'liq o'qiladi, qo'shimcha holat faqat ikki joyni sinxron
// tutish muammosini tug'dirardi.
function bundleRowsValue() {
  return [...document.querySelectorAll('#planBundleRows .bundle-row')]
    .map((row) => ({
      child_plan_id: row.querySelector('.bundle-plan').value,
      quantity: Math.max(1, Number(row.querySelector('.bundle-qty').value || 1)),
    }))
    .filter((row) => row.child_plan_id);
}

function updateBundleSummary() {
  const box = document.getElementById('planBundleSummary');
  if (!box) return;
  const rows = bundleRowsValue();
  if (!rows.length) {
    box.textContent = 'Tarkib bo\'sh — kamida 2 ta obuna qo\'shing.';
    return;
  }
  // Alohida-alohida sotib olinsa qancha turardi — to'plam narxini qo'yishda
  // asosiy mo'ljal shu. Tejamkorlik 15-25% atrofida bo'lsa to'plam ishlaydi.
  const parts = rows.reduce((sum, row) => {
    const plan = state.plans.find((p) => p.id === row.child_plan_id);
    return sum + Number(plan?.price || 0) * row.quantity;
  }, 0);
  const price = Number(document.getElementById('planPrice').value || 0);
  const saving = parts - price;
  const pct = parts > 0 ? Math.round((saving / parts) * 100) : 0;
  box.textContent = price > 0
    ? `Alohida: ${money(parts)} UZS · To'plam: ${money(price)} UZS · Mijoz tejaydi: ${money(saving)} UZS (${pct}%)`
    : `Alohida olinganda: ${money(parts)} UZS. To'plam narxini kiriting.`;
}

function bundleRowHtml(row = {}) {
  // To'plam ichiga to'plam qo'shib bo'lmaydi (bazada ham trigger bor) va
  // variant (ota rejasi bor) ham ro'yxatga kirmaydi — ular mustaqil sotilmaydi.
  const options = state.plans
    .filter((p) => !p.is_bundle && !p.parent_plan_id)
    .map((p) => `<option value="${esc(p.id)}"${p.id === row.child_plan_id ? ' selected' : ''}>${esc(p.name)} — ${money(p.price)} UZS</option>`)
    .join('');
  return `<div class="bundle-row" style="display:flex;gap:.5rem;align-items:center;margin-bottom:.4rem">
    <select class="bundle-plan" style="flex:1"><option value="">— obunani tanlang —</option>${options}</select>
    <input class="bundle-qty" type="number" min="1" max="10" value="${esc(row.quantity || 1)}" style="width:72px" title="Nechta" />
    <button type="button" class="ghost bundle-remove" title="Olib tashlash">✕</button>
  </div>`;
}

function renderBundleRows(rows = []) {
  const root = document.getElementById('planBundleRows');
  if (!root) return;
  root.innerHTML = (rows.length ? rows : []).map(bundleRowHtml).join('');
  const isBundle = document.getElementById('planIsBundle').checked;
  document.getElementById('planBundleBox').hidden = !isBundle;
  updateBundleSummary();
}

function initBundleEditor() {
  const toggle = document.getElementById('planIsBundle');
  if (!toggle) return;
  toggle.addEventListener('change', () => {
    const box = document.getElementById('planBundleBox');
    box.hidden = !toggle.checked;
    // Birinchi yoqilganda ikkita bo'sh qator — to'plam ta'rifi bo'yicha
    // kamida ikkita mahsulot bo'ladi.
    if (toggle.checked && !document.querySelectorAll('#planBundleRows .bundle-row').length) {
      renderBundleRows([{}, {}]);
    }
  });
  document.getElementById('planBundleAdd')?.addEventListener('click', () => {
    document.getElementById('planBundleRows').insertAdjacentHTML('beforeend', bundleRowHtml());
    updateBundleSummary();
  });
  document.getElementById('planBundleRows')?.addEventListener('click', (event) => {
    if (!event.target.closest('.bundle-remove')) return;
    event.target.closest('.bundle-row').remove();
    updateBundleSummary();
  });
  document.getElementById('planBundleRows')?.addEventListener('change', updateBundleSummary);
  document.getElementById('planPrice')?.addEventListener('input', updateBundleSummary);
}

function fillPlanForm(item = {}) {
  document.getElementById('planId').value = item.id || '';
  document.getElementById('planCategoryId').value = item.category_id || state.categories[0]?.id || '';
  document.getElementById('planParentPlanId').value = item.parent_plan_id || '';
  document.getElementById('planName').value = item.name || '';
  document.getElementById('planSlug').value = item.slug || '';
  document.getElementById('planButtonLabel').value = item.button_label || '';
  document.getElementById('planPrice').value = item.price || '';
  document.getElementById('planCurrency').value = item.currency || 'UZS';
  document.getElementById('planOldPrice').value = item.old_price || '';
  document.getElementById('planCostPrice').value = item.cost_price ?? '';
  document.getElementById('planOfficialPrice').value = item.official_price || '';
  document.getElementById('planIsPopular').checked = item.is_popular ?? false;
  document.getElementById('planTags').value = Array.isArray(item.tags) ? item.tags.join(',') : '';
  document.getElementById('planDeliveryType').value = item.delivery_type || 'manual';
  document.getElementById('planDuration').value = item.duration || '';
  document.getElementById('planSortOrder').value = item.sort_order || 1;
  document.getElementById('planImageUrl').value = item.image_url || '';
  document.getElementById('planWarrantyText').value = item.warranty_text || '';
  document.getElementById('planRulesText').value = item.rules_text || '';
  document.getElementById('planDescription').value = item.description || '';
  document.getElementById('planHowItWorksText').value = item.how_it_works_text || '';
  document.getElementById('planPaymentInstructions').value = item.payment_instructions || '';
  document.getElementById('planDeliveryInstructions').value = item.delivery_instructions || '';
  document.getElementById('planIsActive').checked = item.is_active ?? true;
  document.getElementById('planIsBundle').checked = item.is_bundle ?? false;
  renderBundleRows(
    (state.bundleItems || [])
      .filter((b) => b.bundle_plan_id === item.id)
      .sort((a, b) => Number(a.sort_order || 0) - Number(b.sort_order || 0))
      .map((b) => ({ child_plan_id: b.child_plan_id, quantity: Number(b.quantity || 1) })),
  );
  document.getElementById('planFormTitle').textContent = item.id ? 'Rejani tahrirlash' : 'Reja qo\'shish';
  const preview = document.getElementById('planImagePreview');
  if (item.image_url) { preview.src = item.image_url; preview.style.display = 'block'; }
  else { preview.src = ''; preview.style.display = 'none'; }
}

// --- Banners ---
function renderBanners() {
  const root = document.getElementById('bannersList');
  root.innerHTML = `<table><thead><tr><th>Sarlavha</th><th>Rasm</th><th>Tartib</th><th>Holat</th><th></th></tr></thead><tbody>${state.banners.map((b) => `
    <tr>
      <td>${esc(b.title)}</td>
      <td>${b.image_url ? '<span class="badge">✓</span>' : '-'}</td>
      <td>${esc(b.sort_order || 0)}</td>
      <td><span class="badge">${b.is_active ? 'Faol' : 'NoFaol'}</span></td>
      <td>
        <button class="ghost edit-banner" data-id="${b.id}">Edit</button>
        <button class="ghost danger delete-banner" data-id="${b.id}">Delete</button>
      </td>
    </tr>`).join('')}</tbody></table>`;
}

function fillBannerForm(item = {}) {
  document.getElementById('bannerId').value = item.id || '';
  document.getElementById('bannerTitle').value = item.title || '';
  document.getElementById('bannerSubtitle').value = item.subtitle || '';
  document.getElementById('bannerBtnText').value = item.btn_text || '';
  document.getElementById('bannerLink').value = item.link || '';
  document.getElementById('bannerGradient').value = item.gradient || '';
  document.getElementById('bannerSortOrder').value = item.sort_order || 1;
  document.getElementById('bannerImageUrl').value = item.image_url || '';
  document.getElementById('bannerIsActive').checked = item.is_active ?? true;
  document.getElementById('bannerFormTitle').textContent = item.id ? 'Banner tahrirlash' : 'Banner qo\'shish';
  const preview = document.getElementById('bannerImagePreview');
  if (item.image_url) { preview.src = item.image_url; preview.style.display = 'block'; }
  else { preview.src = ''; preview.style.display = 'none'; }
}

// --- Promos ---
function renderPromos() {
  const root = document.getElementById('promosList');
  const planName = (id) => state.plans.find((pl) => pl.id === id)?.name || id;
  root.innerHTML = `<table><thead><tr><th>Kod</th><th>Chegirma</th><th>Tovarlar</th><th>Min buyurtma</th><th>Ishlatildi</th><th>Muddat</th><th>Holat</th><th></th></tr></thead><tbody>${state.promos.map((p) => `
    <tr>
      <td><strong>${esc(p.code)}</strong>${p.is_one_time ? ' <span class="badge">1x</span>' : ''}</td>
      <td>${money(p.discount_value)}${p.discount_type === 'fixed' ? ' UZS' : p.discount_type === 'cashback_percent' ? '% cashback' : '%'}</td>
      <td>${p.plan_ids?.length ? esc(p.plan_ids.map(planName).join(', ')) : '<span class="badge">Hammasi</span>'}</td>
      <td>${money(p.min_order_amount)}</td>
      <td>${esc(p.used_count || 0)}${p.max_uses ? `/${esc(p.max_uses)}` : ''}</td>
      <td>${p.expires_at ? esc(String(p.expires_at).slice(0, 10)) : '-'}</td>
      <td><span class="badge">${p.is_active ? 'Faol' : 'NoFaol'}</span></td>
      <td>
        <button class="ghost promo-usage" data-code="${esc(p.code)}">Batafsil</button>
        <button class="ghost edit-promo" data-id="${esc(p.id)}">Edit</button>
        <button class="ghost danger delete-promo" data-id="${esc(p.id)}">Del</button>
      </td>
    </tr>`).join('')}</tbody></table>`;
}

function fillPromoForm(item = {}) {
  document.getElementById('promoId').value = item.id || '';
  document.getElementById('promoCode').value = item.code || '';
  document.getElementById('promoDiscountType').value = item.discount_type || 'percent';
  document.getElementById('promoDiscountValue').value = item.discount_value ?? '';
  document.getElementById('promoMinOrder').value = item.min_order_amount ?? 0;
  document.getElementById('promoMaxUses').value = item.max_uses ?? '';
  document.getElementById('promoExpiresAt').value = item.expires_at ? String(item.expires_at).slice(0, 10) : '';
  const promoPlans = document.getElementById('promoPlanIds');
  if (promoPlans) {
    const chosen = new Set((item.plan_ids || []).map(String));
    [...promoPlans.options].forEach((o) => { o.selected = chosen.has(o.value); });
  }
  document.getElementById('promoIsOneTime').checked = item.is_one_time ?? false;
  document.getElementById('promoIsActive').checked = item.is_active ?? true;
  document.getElementById('promoFormTitle').textContent = item.id ? 'Promokodni tahrirlash' : 'Promokod qo\'shish';
}

// --- Reviews ---
function renderReviews() {
  const root = document.getElementById('reviewsList');
  const statusFilter = document.getElementById('reviewStatusFilter')?.value || '';
  const filtered = statusFilter ? state.reviews.filter((r) => r.status === statusFilter) : state.reviews;
  root.innerHTML = `<table><thead><tr><th>Foydalanuvchi</th><th>Reja</th><th>Baho</th><th>Sharh</th><th>Holat</th><th></th></tr></thead><tbody>${filtered.map((r) => `
    <tr>
      <td>${userLinkHtml(r.user_telegram_id, r.user_name || r.user_telegram_id)}</td>
      <td>${esc(state.plans.find((p) => p.id === r.plan_id)?.name || r.plan_id)}</td>
      <td class="review-stars">${'★'.repeat(Math.max(0, Math.min(5, Number(r.rating) || 0)))}${'☆'.repeat(5 - Math.max(0, Math.min(5, Number(r.rating) || 0)))}</td>
      <td>${esc(r.text || '-')}</td>
      <td><span class="badge">${esc(r.status || 'pending')}</span></td>
      <td>
        ${r.status !== 'approved' ? `<button class="ghost review-action" data-action="approve" data-id="${r.id}">✓</button>` : ''}
        ${r.status !== 'rejected' ? `<button class="ghost danger review-action" data-action="reject" data-id="${r.id}">✕</button>` : ''}
        <button class="ghost danger review-action" data-action="delete" data-id="${r.id}">Del</button>
      </td>
    </tr>`).join('')}</tbody></table>`;
}

// --- FAQ ---
function renderFaq() {
  const root = document.getElementById('faqList');
  root.innerHTML = `<table><thead><tr><th>Savol</th><th>Tartib</th><th>Holat</th><th></th></tr></thead><tbody>${state.faq.map((f, idx) => `
    <tr>
      <td>${esc(f.question)}</td>
      <td>${esc(f.sort_order || 0)}</td>
      <td><span class="badge">${f.is_active ? 'Faol' : 'NoFaol'}</span></td>
      <td class="faq-order-btns">
        ${idx > 0 ? `<button class="ghost faq-move" data-id="${f.id}" data-dir="up">↑</button>` : ''}
        ${idx < state.faq.length - 1 ? `<button class="ghost faq-move" data-id="${f.id}" data-dir="down">↓</button>` : ''}
        <button class="ghost edit-faq" data-id="${f.id}">Edit</button>
        <button class="ghost danger delete-faq" data-id="${f.id}">Del</button>
      </td>
    </tr>`).join('')}</tbody></table>`;
}

function fillFaqForm(item = {}) {
  document.getElementById('faqId').value = item.id || '';
  document.getElementById('faqQuestion').value = item.question || '';
  document.getElementById('faqAnswer').value = item.answer || '';
  document.getElementById('faqSortOrder').value = item.sort_order || 1;
  document.getElementById('faqIsActive').checked = item.is_active ?? true;
  document.getElementById('faqFormTitle').textContent = item.id ? 'Savolni tahrirlash' : 'Savol qo\'shish';
}

// --- Users ---
// Ro'yxatni toraytiruvchi filtrlar. Qidiruvdan tashqari holat bo'yicha
// (bloklangan/faol, balansi bor, xarid qilgan) ham saralash mumkin.
const USER_FILTERS = {
  active: (u) => !u.is_blocked,
  blocked: (u) => Boolean(u.is_blocked),
  withBalance: (u) => Number(u.balance || 0) > 0,
  buyers: (u) => Number(u.purchases || 0) > 0,
  noPurchase: (u) => Number(u.purchases || 0) === 0,
};

const USER_SORTS = {
  spent: (a, b) => Number(b.total_spent || 0) - Number(a.total_spent || 0),
  balance: (a, b) => Number(b.balance || 0) - Number(a.balance || 0),
  purchases: (a, b) => Number(b.purchases || 0) - Number(a.purchases || 0),
  activity: (a, b) => new Date(b.last_activity || 0) - new Date(a.last_activity || 0),
};

function renderUsers(filter = '') {
  const q = filter.toLowerCase();
  const qDigits = q.replace(/\D/g, '');
  // Raqam bermaganlar "foydalanuvchi safida" emas: ro'yxatda sukut bo'yicha
  // yashirin, faqat belgi qo'yilsa ko'rinadi. Lekin qidiruvda HAMMA qidiriladi —
  // aks holda raqamsiz odamni ID/username bo'yicha topib, balans qo'shib bo'lmasdi.
  const showNoPhone = Boolean(document.getElementById('userShowNoPhone')?.checked) || Boolean(q);
  const base = showNoPhone ? state.users : state.users.filter((u) => u.phone);
  let filtered = q ? base.filter((u) =>
    String(u.telegram_id).includes(q) ||
    (u.username || '').toLowerCase().includes(q) ||
    (u.full_name || '').toLowerCase().includes(q) ||
    (qDigits && String(u.phone || '').replace(/\D/g, '').includes(qDigits)) ||
    (u.tags || []).some((t) => String(t).toLowerCase().includes(q)) ||
    (u.admin_note || '').toLowerCase().includes(q)
  ) : base;

  const mode = document.getElementById('userFilter')?.value || '';
  if (USER_FILTERS[mode]) filtered = filtered.filter(USER_FILTERS[mode]);

  const sortKey = document.getElementById('userSort')?.value || 'new';
  // 'new' — serverdan kelgan tartib (created_at desc), qayta saralash shart emas.
  if (USER_SORTS[sortKey]) filtered = [...filtered].sort(USER_SORTS[sortKey]);
  const root = document.getElementById('usersList');
  // Ilgari qat'iy 100 ta ko'rsatilib "+N ta yana..." deb yozilardi va qolganiga
  // yetib bo'lmasdi. Endi "Yana ko'rsatish" tugmasi bilan ochiladi.
  const shown = filtered.slice(0, state.usersShown);
  root.innerHTML = `<table><thead><tr><th>Telegram ID</th><th>Username</th><th>Ism</th><th>Telefon</th><th>Balans</th><th>Sarflagan</th><th>Xaridlar</th><th>Faollik</th><th>Teglar</th><th>Blocked</th><th></th></tr></thead><tbody>${shown.map((u) => `
    <tr>
      <td>${userLinkHtml(u.telegram_id)}</td>
      <td>${u.username ? `@${esc(u.username)}` : '-'}</td>
      <td>${esc(u.full_name || '-')}${u.admin_note ? ` <span title="${esc(u.admin_note)}">📝</span>` : ''}</td>
      <td>${u.phone ? `${esc(u.phone)}${u.phone_verified_at ? ' <span title="Telegram orqali tasdiqlangan">✅</span>' : ''}` : '<span class="hint">yo\'q</span>'}</td>
      <td>${money(u.balance)}</td>
      <td>${money(u.total_spent)}</td>
      <td>${esc(u.purchases || 0)}</td>
      <td>${u.last_activity ? esc(new Date(u.last_activity).toLocaleDateString('uz-UZ')) : '-'}</td>
      <td>${(u.tags || []).map((t) => `<span class="badge">${esc(t)}</span>`).join(' ') || '-'}</td>
      <td>${u.is_blocked ? '🚫' : '-'}</td>
      <td>
        <button class="ghost user-detail" data-id="${esc(u.telegram_id)}">Batafsil</button>
        <button class="ghost user-action" data-action="${u.is_blocked ? 'unblock' : 'block'}" data-id="${esc(u.telegram_id)}">${u.is_blocked ? 'Unblock' : 'Block'}</button>
        <button class="ghost user-msg" data-id="${esc(u.telegram_id)}">Xabar</button>
      </td>
    </tr>`).join('')}</tbody></table>`;

  const countEl = document.getElementById('usersCount');
  if (countEl) {
    const withPhone = state.users.filter((u) => u.phone).length;
    const noPhone = state.users.length - withPhone;
    countEl.textContent = filtered.length
      ? `${shown.length} / ${filtered.length} ta ko'rsatilmoqda (raqam bergan: ${withPhone}, raqamsiz: ${noPhone}${showNoPhone ? '' : ' — yashirin'})`
      : `Foydalanuvchi topilmadi (raqam bergan: ${withPhone}, raqamsiz: ${noPhone}${showNoPhone ? '' : ' — yashirin'})`;
  }
  const moreBtn = document.getElementById('usersLoadMore');
  if (moreBtn) moreBtn.hidden = filtered.length <= shown.length;
}

// --- E'tibor talab qiladigan buyurtmalar (Dashboard bloki) ---
const ATTENTION_ICON = { manual: '🖐', stock: '📭', failed: '⚠️', receipt: '🧾', exception: '🚨', retry: '🔁' };

function renderAttention(items = []) {
  const root = document.getElementById('attentionList');
  const count = document.getElementById('attentionCount');
  const badge = document.getElementById('attentionBadge');
  if (count) count.textContent = String(items.length);
  if (badge) {
    badge.textContent = String(items.length);
    badge.hidden = items.length === 0;
  }
  if (!root) return;
  if (!items.length) {
    root.innerHTML = '<p class="detail-empty">Hammasi joyida — muammoli buyurtma yo\'q.</p>';
    return;
  }
  root.innerHTML = `<table><thead><tr><th>№</th><th>Mijoz</th><th>Obuna</th><th>Summa</th><th>Muammo</th><th>Vaqt</th><th>Amal</th></tr></thead><tbody>${items.map((it) => `
    <tr>
      <td>${esc(it.order_number)}</td>
      <td>${userLinkHtml(it.user_telegram_id, userLabel(it.user))}</td>
      <td>${esc(it.plan_name)}</td>
      <td>${money(it.amount)}</td>
      <td>${it.kinds.map((k, i) => `<span class="badge">${ATTENTION_ICON[k] || ''} ${esc(it.reasons[i])}</span>`).join(' ')}${it.note ? `<div class="hint">${esc(it.note)}</div>` : ''}</td>
      <td>${dt(it.created_at)}</td>
      <td>
        <button class="ghost order-detail" data-id="${esc(it.id)}">${it.kinds.includes('manual') ? '📦 Yetkazish' : 'Batafsil'}</button>
        ${it.kinds.includes('stock') ? `<button class="ghost attention-stock" data-plan="${esc(it.plan_id || '')}">🔑 Inventar</button>` : ''}
        ${it.kinds.includes('failed') || it.kinds.includes('stock') || it.kinds.includes('exception') ? `<button class="ghost order-action" data-action="retry_delivery" data-id="${esc(it.id)}">Retry</button>` : ''}
        ${it.kinds.includes('receipt') ? `<button class="ghost order-action" data-action="approve" data-id="${esc(it.id)}">Approve</button>` : ''}
        ${it.kinds.includes('receipt') ? '' : `<button class="ghost order-action" data-action="close_silent" data-id="${esc(it.id)}" title="Mijozga xabarsiz yakunlash (tashqarida hal qilingan bo'lsa)">Yopish</button>`}
      </td>
    </tr>`).join('')}</tbody></table>`;
}

async function loadAttention() {
  try {
    const data = await api('admin-orders?attention=1');
    renderAttention(data.items || []);
  } catch (error) {
    const root = document.getElementById('attentionList');
    if (root) root.innerHTML = `<p class="detail-empty">${esc(error.message || 'Yuklanmadi')}</p>`;
  }
}

function dashboardParams() {
  const params = new URLSearchParams();
  const from = document.getElementById('dashFrom')?.value;
  const to = document.getElementById('dashTo')?.value;
  if (from) params.set('from', from);
  if (to) params.set('to', to);
  const q = params.toString();
  return q ? `?${q}` : '';
}

async function loadDashboard() {
  const [dash] = await Promise.all([api(`admin-dashboard${dashboardParams()}`), loadAttention()]);
  renderStats(dash.stats);
  // Serverning tanlagan oralig'ini maydonlarga qaytaramiz (birinchi yuklashda bo'sh edi)
  if (dash.stats?.range) {
    const f = document.getElementById('dashFrom');
    const t = document.getElementById('dashTo');
    if (f && !f.value) f.value = dash.stats.range.from;
    if (t && !t.value) t.value = dash.stats.range.to;
  }
}
document.getElementById('dashApply')?.addEventListener('click', () => loadDashboard().catch((e) => alert(e.message)));
document.querySelectorAll('.dash-quick').forEach((btn) => btn.addEventListener('click', () => {
  const days = Number(btn.dataset.days || 30);
  const tz = (d) => d.toLocaleDateString('en-CA', { timeZone: 'Asia/Tashkent' });
  const now = new Date();
  document.getElementById('dashTo').value = tz(now);
  document.getElementById('dashFrom').value = tz(new Date(now.getTime() - (days - 1) * 86400000));
  loadDashboard().catch((e) => alert(e.message));
}));

// --- Balans harakatlari ---
const WALLET_LABEL = { credit: 'To\'ldirish', debit: 'Xarid', refund: 'Qaytarish', bonus: 'Bonus', admin_credit: 'Admin qo\'shdi', admin_debit: 'Admin yechdi', cashback: 'Cashback', referral: 'Referal' };
async function loadWallet() {
  const params = new URLSearchParams({ report: 'wallet' });
  const type = document.getElementById('walletType')?.value;
  const user = document.getElementById('walletUser')?.value.trim();
  const from = document.getElementById('walletFrom')?.value;
  const to = document.getElementById('walletTo')?.value;
  if (type) params.set('type', type);
  if (user) params.set('user', user);
  if (from) params.set('from', from);
  if (to) params.set('to', to);
  const root = document.getElementById('walletList');
  try {
    const data = await api(`admin-reports?${params.toString()}`);
    const sel = document.getElementById('walletType');
    if (sel && sel.options.length <= 1) {
      sel.innerHTML = '<option value="">Barcha turlar</option>' + (data.types || []).map((t) => `<option value="${esc(t)}">${esc(WALLET_LABEL[t] || t)}</option>`).join('');
    }
    const s = data.summary || {};
    const byType = s.by_type || {};
    document.getElementById('walletStats').innerHTML = [
      ['Kirim (jami)', `${money(s.total_in)} UZS`],
      ['Chiqim (jami)', `${money(s.total_out)} UZS`],
      ...Object.entries(byType).filter(([, v]) => v.count > 0).map(([t, v]) => [`${WALLET_LABEL[t] || t} (${v.count})`, `${money(v.sum)} UZS`]),
    ].map(([l, v]) => `<div class="card"><h3>${esc(l)}</h3><strong>${esc(v)}</strong></div>`).join('');
    const items = data.items || [];
    root.innerHTML = items.length
      ? `<table><thead><tr><th>Vaqt</th><th>Mijoz</th><th>Tur</th><th>Summa</th><th>Izoh</th><th>Admin</th></tr></thead><tbody>${items.map((r) => `
        <tr>
          <td>${dt(r.created_at)}</td>
          <td>${userLinkHtml(r.user_telegram_id, userLabel(r.user))}</td>
          <td><span class="badge">${esc(WALLET_LABEL[r.type] || r.type)}</span></td>
          <td>${['debit', 'admin_debit'].includes(r.type) ? '−' : '+'}${money(Math.abs(r.amount))}</td>
          <td>${esc(r.description || '-')}</td>
          <td>${esc(r.admin_id || '-')}</td>
        </tr>`).join('')}</tbody></table>${s.truncated ? '<p class="hint">Faqat oxirgi yozuvlar ko\'rsatildi — oraliqni toraytiring.</p>' : ''}`
      : '<p class="detail-empty">Bu filtr bo\'yicha harakat yo\'q.</p>';
  } catch (error) {
    root.innerHTML = `<p class="detail-empty">${esc(error.message || 'Yuklanmadi')}</p>`;
  }
}
document.getElementById('walletApply')?.addEventListener('click', () => loadWallet());

// --- Jurnal (audit) ---
async function loadAudit() {
  const params = new URLSearchParams({ report: 'audit' });
  const action = document.getElementById('auditAction')?.value;
  const search = document.getElementById('auditSearch')?.value.trim();
  const from = document.getElementById('auditFrom')?.value;
  const to = document.getElementById('auditTo')?.value;
  if (action) params.set('action', action);
  if (search) params.set('search', search);
  if (from) params.set('from', from);
  if (to) params.set('to', to);
  const root = document.getElementById('auditList');
  try {
    const data = await api(`admin-reports?${params.toString()}`);
    const sel = document.getElementById('auditAction');
    if (sel && data.actions?.length) {
      const current = sel.value;
      const known = new Set([...sel.options].map((o) => o.value));
      for (const a of data.actions) if (!known.has(a)) sel.insertAdjacentHTML('beforeend', `<option value="${esc(a)}">${esc(a)}</option>`);
      sel.value = current;
    }
    const items = data.items || [];
    const meta = (m) => {
      if (!m || typeof m !== 'object' || !Object.keys(m).length) return '-';
      const s = JSON.stringify(m);
      return s.length > 140 ? `${s.slice(0, 140)}…` : s;
    };
    root.innerHTML = items.length
      ? `<table><thead><tr><th>Vaqt</th><th>Amal</th><th>Holat</th><th>Buyurtma</th><th>Mijoz</th><th>Tafsilot</th></tr></thead><tbody>${items.map((r) => `
        <tr>
          <td>${dt(r.created_at)}</td>
          <td><strong>${esc(r.action)}</strong></td>
          <td>${esc(r.status || '-')}</td>
          <td>${r.order_number ? `<button class="ghost order-detail" data-id="${esc(r.order_id)}">#${esc(r.order_number)}</button>` : '-'}</td>
          <td>${r.user_telegram_id ? userLinkHtml(r.user_telegram_id, userLabel(r.user)) : '-'}</td>
          <td class="hint" title="${esc(JSON.stringify(r.metadata || {}))}">${esc(meta(r.metadata))}</td>
        </tr>`).join('')}</tbody></table>`
      : '<p class="detail-empty">Yozuv topilmadi.</p>';
  } catch (error) {
    root.innerHTML = `<p class="detail-empty">${esc(error.message || 'Yuklanmadi')}</p>`;
  }
}
document.getElementById('auditApply')?.addEventListener('click', () => loadAudit());
document.getElementById('auditList')?.addEventListener('click', (event) => {
  const btn = event.target.closest('.order-detail');
  if (btn) openOrderDetail(btn.dataset.id).catch((e) => alert(e.message));
});

async function loadData() {
  const data = await api('admin-data');
  state.categories = data.categories;
  state.plans = data.plans;
  state.bundleItems = Array.isArray(data.bundleItems) ? data.bundleItems : [];
  renderCategories();
  renderPlans();
  await loadOrders();
  await loadInventory();
}

const ORDERS_PAGE = 100;

// Buyurtmalar. Ilgari server qat'iy 50 ta qaytarardi va frontend uni oshirmasdi
// — 500+ buyurtmadan faqat oxirgi 50 tasi ko'rinardi. Endi qidiruv (№ yoki
// Telegram ID) va "Yana yuklash" (offset) bor.
// Joriy filtrlar (holat, tur, sana oralig'i, qidiruv) — ro'yxat va CSV uchun bir xil.
function orderFilterParams() {
  const params = new URLSearchParams();
  const status = document.getElementById('orderStatusFilter')?.value || '';
  const search = document.getElementById('orderSearch')?.value.trim() || '';
  const type = document.getElementById('orderType')?.value || '';
  const from = document.getElementById('orderFrom')?.value || '';
  const to = document.getElementById('orderTo')?.value || '';
  if (status) params.set('status', status);
  if (search) params.set('search', search);
  if (type) params.set('type', type);
  if (from) params.set('from', from);
  if (to) params.set('to', to);
  return params;
}

async function loadOrders({ append = false } = {}) {
  const offset = append ? state.orders.length : 0;
  const params = orderFilterParams();
  params.set('limit', String(ORDERS_PAGE));
  params.set('offset', String(offset));

  const data = await api(`admin-orders?${params.toString()}`);
  const batch = data.orders || [];
  state.orders = append ? [...state.orders, ...batch] : batch;
  state.ordersTotal = Number(data.total ?? state.orders.length);

  renderOrders();
  renderRecentOrders();
}

function renderOrders() {
  const root = document.getElementById('ordersList');
  if (!root) return;
  if (!state.orders.length) {
    root.innerHTML = '<p class="detail-empty">Buyurtma topilmadi.</p>';
  } else {
    root.innerHTML = `<table><thead><tr><th>№</th><th>User</th><th>Reja</th><th>Summa</th><th>Promo</th><th>Chegirma</th><th>Status</th><th>Delivery</th><th>Vaqt</th><th>Amal</th></tr></thead><tbody>${state.orders.map((o) => {
      const canApprove = ['payment_uploaded', 'checking'].includes(o.status);
      const isProcessed = ['approved', 'rejected', 'completed', 'cancelled'].includes(o.status);
      // "To'lov keldi" — tizim aniqlamagan to'lovni qo'lda tasdiqlash: faqat
      // to'lov kutilayotgan va muddati (10 daqiqa) o'tmagan buyurtma.
      const canPay = ['waiting_payment', 'pending_payment'].includes(o.status)
        && (!o.expires_at || new Date(o.expires_at).getTime() > Date.now());
      return `
  <tr>
    <td>${esc(o.order_number)}</td>
    <td>${userLinkHtml(o.user_telegram_id)}</td>
    <td>${esc(o.plan_name || '-')}</td>
    <td>${money(o.unique_price ?? o.amount)}</td>
    <td>${o.promo_code ? `<span class="badge">${esc(o.promo_code)}</span>` : '-'}</td>
    <td>${Number(o.discount_amount || 0) > 0 ? `−${money(o.discount_amount)}` : '-'}</td>
    <td>${esc(o.status)}</td>
    <td>${esc(o.delivery_status || '-')}</td>
    <td>${dt(o.created_at)}</td>
    <td>
      <button class="ghost order-detail" data-id="${esc(o.id)}">Batafsil</button>
      ${canPay ? `<button class="order-action" data-action="mark_paid" data-id="${esc(o.id)}">💵 To'lov keldi</button>` : ''}
      <button class="ghost order-action" data-action="approve" data-id="${esc(o.id)}" ${canApprove ? '' : 'disabled'}>Approve</button>
      <button class="ghost danger order-action" data-action="reject" data-id="${esc(o.id)}" ${isProcessed ? 'disabled' : ''}>Reject</button>
      <button class="ghost order-action" data-action="retry_delivery" data-id="${esc(o.id)}">Retry</button>
      <button class="ghost order-action" data-action="complete" data-id="${esc(o.id)}">Complete</button>
    </td>
  </tr>`;
    }).join('')}</tbody></table>`;
  }

  const countEl = document.getElementById('ordersCount');
  if (countEl) countEl.textContent = `${state.orders.length} / ${state.ordersTotal} ta buyurtma`;
  const moreBtn = document.getElementById('ordersLoadMore');
  if (moreBtn) moreBtn.hidden = state.orders.length >= state.ordersTotal;
}

// Dashboard uchun so'nggi 6 ta buyurtma (faqat ko'rish)
function renderRecentOrders() {
  const root = document.getElementById('recentOrders');
  if (!root) return;
  const recent = state.orders.slice(0, 6);
  if (!recent.length) { root.innerHTML = '<p>Buyurtmalar yo\'q</p>'; return; }
  root.innerHTML = `<table><thead><tr><th>№</th><th>User</th><th>Reja</th><th>Summa</th><th>Status</th><th>Vaqt</th></tr></thead><tbody>${recent.map((o) => `
    <tr><td>${esc(o.order_number)}</td><td>${userLinkHtml(o.user_telegram_id)}</td><td>${esc(o.plan_name || '-')}</td><td>${money(o.unique_price ?? o.amount)}</td><td><span class="badge">${esc(o.status)}</span></td><td>${dt(o.created_at)}</td></tr>`).join('')}</tbody></table>`;
}

async function loadInventory() {
  const planId = document.getElementById('inventoryPlanId')?.value;
  if (!planId) return;
  const data = await api(`admin-inventory?plan_id=${encodeURIComponent(planId)}`);
  state.inventory = data.items || [];
  const c = data.counts || {};
  document.getElementById('inventoryCounts').innerHTML = `available:${c.available || 0}, reserved:${c.reserved || 0}, delivered:${c.delivered || 0}, sold:${c.sold || 0}, disabled:${c.disabled || 0}`;
  renderInventory();
}

function renderInventory() {
  const root = document.getElementById('inventoryList');
  if (!root) return;
  const statusFilter = document.getElementById('inventoryStatusFilter')?.value || '';
  const rows = statusFilter ? state.inventory.filter((i) => i.status === statusFilter) : state.inventory;

  if (!rows.length) {
    root.innerHTML = '<p class="detail-empty">Bu filtr bo\'yicha akkaunt yo\'q.</p>';
    return;
  }

  // "Kimga" va "Sotilgan" ustunlari: bu ma'lumot bazada allaqachon bor edi
  // (assigned_user_telegram_id, sold_at/delivered_at) — faqat ko'rsatilmasdi.
  root.innerHTML = `<table><thead><tr><th>Type</th><th>Login</th><th>Password</th><th>Key</th><th>Status</th><th>Kimga</th><th>Sotilgan</th><th>Qo'shilgan</th><th></th></tr></thead><tbody>${rows.map((i) => {
    const soldAt = i.sold_at || i.delivered_at || i.reserved_at;
    return `<tr data-inv-id="${esc(i.id)}">
  <td>${esc(i.type)}</td>
  <td class="inv-login">${esc(i.login || '-')}</td>
  <td class="inv-pass">${esc(i.password_encrypted || '-')}</td>
  <td class="inv-key">${esc(i.license_key_encrypted || '-')}</td>
  <td>${esc(i.status)}</td>
  <td>${i.assigned_user_telegram_id ? userLinkHtml(i.assigned_user_telegram_id) : '-'}</td>
  <td>${soldAt ? dt(soldAt) : '-'}</td>
  <td>${dt(i.created_at)}</td>
  <td>
    <button class="ghost inv-detail" data-id="${esc(i.id)}">Batafsil</button>
    <button class="ghost inv-reveal owner-only" data-id="${esc(i.id)}">Ko'rish</button>
    <button class="ghost danger inv-disable" data-id="${esc(i.id)}">Disable</button>
  </td></tr>`;
  }).join('')}</tbody></table>`;
}

async function loadBanners() {
  try {
    const data = await api('admin-banners');
    state.banners = data.banners || [];
    renderBanners();
  } catch { state.banners = []; }
}

async function loadPromos() {
  try {
    const data = await api('admin-promos');
    state.promos = data.promos || [];
    renderPromos();
  } catch { state.promos = []; }
}

async function loadReviews() {
  try {
    const data = await api('admin-reviews');
    state.reviews = data.reviews || [];
    renderReviews();
  } catch { state.reviews = []; }
}

async function loadFaq() {
  try {
    const data = await api('admin-faq');
    state.faq = data.items || [];
    renderFaq();
  } catch { state.faq = []; }
}

// --- Murojaatlar (bot ichidagi qo'llab-quvvatlash) ---
let supportCountTimer = null;
let supportCurrentId = null;

async function loadSupportCount() {
  try {
    const { unread = 0 } = await api('admin-support?count=1');
    const badge = document.getElementById('supportBadge');
    if (badge) {
      badge.textContent = String(unread);
      badge.hidden = !unread;
    }
  } catch { /* nishon muhim emas */ }
}

async function loadSupport() {
  const root = document.getElementById('supportList');
  if (!root) return;
  try {
    const data = await api('admin-support');
    if (data.migrationMissing) {
      root.innerHTML = `<p class="detail-empty">${esc(data.hint)}</p>`;
      return;
    }
    const convs = data.conversations || [];
    root.innerHTML = convs.length
      ? `<table><thead><tr><th>Mijoz</th><th>Oxirgi xabar</th><th>Buyurtma</th><th>Vaqt</th><th></th></tr></thead><tbody>${convs.map((c) => {
        const last = c.last || {};
        const preview = last.text ? String(last.text).slice(0, 80) + (last.text.length > 80 ? '…' : '') : (last.file_type ? '📎 fayl' : '—');
        return `<tr>
          <td>${userLinkHtml(c.telegram_id, userLabel(c.user || { telegram_id: c.telegram_id }))}${c.unread ? ` <span class="badge">${esc(c.unread)} yangi</span>` : ''}</td>
          <td>${last.direction === 'out' ? '↩️ ' : ''}${esc(preview)}</td>
          <td>${c.order_number ? `#${esc(c.order_number)}` : '-'}</td>
          <td>${dt(last.created_at)}</td>
          <td><button class="ghost support-open" data-id="${esc(c.telegram_id)}">Ochish</button></td>
        </tr>`;
      }).join('')}</tbody></table>`
      : '<p class="detail-empty">Hozircha murojaat yo\'q.</p>';
  } catch (error) {
    root.innerHTML = `<p class="detail-empty">${esc(error.message || 'Yuklanmadi')}</p>`;
  }
}

function renderSupportThread(data) {
  const u = data.user || {};
  document.getElementById('supportThreadTitle').textContent = `Suhbat: ${userLabel(u)}${u.phone ? ` · ${u.phone}` : ''}`;
  const FILE = { photo: '🖼 Rasm', document: '📎 Fayl', video: '🎬 Video', voice: '🎤 Ovozli xabar' };
  const root = document.getElementById('supportThread');
  root.innerHTML = (data.messages || []).map((m) => [
    `<div class="support-msg ${m.direction === 'out' ? 'out' : ''}">`,
    `<div class="support-meta">${m.direction === 'out' ? esc(m.admin_name || 'Admin') : 'Mijoz'} · ${dt(m.created_at)}${m.order_number ? ` · #${esc(m.order_number)}` : ''}</div>`,
    m.file_type ? `<div>${esc(FILE[m.file_type] || '📎 Fayl')} <span class="hint">(nusxasi Telegram'da adminlarga yuborilgan)</span></div>` : '',
    m.text ? `<div class="support-text">${esc(m.text)}</div>` : '',
    '</div>',
  ].join('')).join('') || '<p class="detail-empty">Xabar yo\'q.</p>';
  root.scrollTop = root.scrollHeight;
}

async function openSupportThread(userId) {
  supportCurrentId = userId;
  const card = document.getElementById('supportThreadCard');
  card.hidden = false;
  document.getElementById('supportReplyMsg').textContent = '';
  document.getElementById('supportThread').innerHTML = '<p class="detail-empty">Yuklanmoqda…</p>';
  const data = await api(`admin-support?user_id=${encodeURIComponent(userId)}`);
  renderSupportThread(data);
  card.scrollIntoView({ behavior: 'smooth', block: 'start' });
  loadSupportCount();
  loadSupport();
}

document.getElementById('supportRefresh')?.addEventListener('click', () => loadSupport());
document.getElementById('supportList')?.addEventListener('click', (event) => {
  const btn = event.target.closest('.support-open');
  if (btn) openSupportThread(btn.dataset.id).catch((e) => alert(e.message));
});
document.getElementById('supportThreadClose')?.addEventListener('click', () => {
  document.getElementById('supportThreadCard').hidden = true;
  supportCurrentId = null;
});
document.getElementById('supportReplySend')?.addEventListener('click', async () => {
  if (!supportCurrentId) return;
  const textEl = document.getElementById('supportReplyText');
  const msg = document.getElementById('supportReplyMsg');
  const btn = document.getElementById('supportReplySend');
  const text = textEl.value.trim();
  if (!text) { msg.style.color = 'var(--danger)'; msg.textContent = 'Javob yozing'; return; }
  btn.disabled = true;
  msg.style.color = '';
  msg.textContent = 'Yuborilmoqda…';
  try {
    await api('admin-support', { method: 'POST', body: JSON.stringify({ telegram_id: supportCurrentId, text }) });
    textEl.value = '';
    msg.style.color = 'var(--success, #16a34a)';
    msg.textContent = 'Yuborildi';
    renderSupportThread(await api(`admin-support?user_id=${encodeURIComponent(supportCurrentId)}`));
    loadSupport();
  } catch (error) {
    msg.style.color = 'var(--danger)';
    msg.textContent = error.message || 'Xatolik';
  } finally {
    btn.disabled = false;
  }
});

// --- Leadlar (saytdagi forma) ---
function renderLeads() {
  const root = document.getElementById('leadsList');
  if (!root) return;
  const badge = document.getElementById('leadsNewBadge');
  const newCount = state.leads.filter((l) => l.status === 'new').length;
  if (badge) {
    badge.textContent = String(newCount);
    badge.hidden = newCount === 0;
  }
  if (!state.leads.length) {
    root.innerHTML = '<p class="hint">Hozircha lead yo\'q.</p>';
    return;
  }
  root.innerHTML = `<table><thead><tr><th>Izlayapti</th><th>Kontakt</th><th>Ism</th><th>Sana</th><th>Holat</th><th></th></tr></thead><tbody>${state.leads.map((l) => `
    <tr>
      <td>${esc(l.wanted)}</td>
      <td>${esc(l.contact)}</td>
      <td>${esc(l.name || '—')}</td>
      <td>${dt(l.created_at)}</td>
      <td><span class="badge">${l.status === 'done' ? 'Bajarildi' : 'Yangi'}</span></td>
      <td>
        ${l.status === 'done'
          ? `<button class="ghost lead-reopen" data-id="${l.id}">Qayta ochish</button>`
          : `<button class="ghost lead-done" data-id="${l.id}">Bajarildi</button>`}
        <button class="ghost danger lead-delete" data-id="${l.id}">Del</button>
      </td>
    </tr>`).join('')}</tbody></table>`;
}

async function loadLeads() {
  try {
    const data = await api('admin-leads');
    state.leads = data.leads || [];
  } catch {
    state.leads = [];
  }
  renderLeads();
}

// --- Referallar ---
function refStatusBadge(status) {
  if (status === 'rewarded') return '<span class="badge">Bonus olgan</span>';
  if (status === 'cancelled') return '<span class="badge">Bekor qilingan</span>';
  return '<span class="badge">Ro\'yxatda</span>';
}

function renderReferrals() {
  const root = document.getElementById('referralsList');
  if (!root) return;
  const meta = state.referralMeta || {};
  const summary = meta.summary || {};

  const statsRoot = document.getElementById('referralStats');
  if (statsRoot) {
    const cards = [
      ['Jami referallar', summary.total ?? 0],
      ['Bonus olganlar', summary.rewarded ?? 0],
      ['To\'langan bonus', money(summary.total_earned)],
      ['Kutilayotgan bonus', money(summary.pending_total)],
    ];
    statsRoot.innerHTML = cards.map(([label, value]) => `<div class="card"><h3>${esc(label)}</h3><strong>${esc(value)}</strong></div>`).join('');
  }
  const hint = document.getElementById('referralTermsHint');
  if (hint) {
    hint.textContent = `Joriy shartlar: yangi do'st uchun ${money(meta.fixed_bonus)} UZS, har xariddan ${Number(meta.percent || 0)}%. O'zgartirish — Sozlamalar bo'limida.`;
  }

  if (!state.referrals.length) {
    root.innerHTML = '<p class="hint">Hozircha referal yo\'q. Bot /start menyusidagi "Do\'st taklif qilish" tugmasi va Mini App profilidagi havola orqali yig\'iladi.</p>';
    return;
  }
  root.innerHTML = `<table><thead><tr>
    <th>Taklif qilgan</th><th>Kelgan do'st</th><th>Sana</th><th>Holat</th>
    <th>Xaridlar</th><th>Ishlagan</th><th>Kutilmoqda</th><th></th>
  </tr></thead><tbody>${state.referrals.map((r) => `
    <tr>
      <td>${userLinkHtml(r.referrer_telegram_id, userLabel(r.referrer))}<div class="hint">${esc(r.referrer_telegram_id)}</div></td>
      <td>${userLinkHtml(r.referred_telegram_id, userLabel(r.referred))}<div class="hint">${esc(r.referred_telegram_id)}</div></td>
      <td>${dt(r.created_at)}</td>
      <td>${refStatusBadge(r.status)}</td>
      <td>${esc(r.paid_orders)}</td>
      <td>${money(r.total_earned)}</td>
      <td>${r.pending_amount > 0 ? `<strong>${money(r.pending_amount)}</strong> (${esc(r.pending_orders)} ta)` : '—'}</td>
      <td>
        ${r.pending_amount > 0 && r.status !== 'cancelled'
          ? `<button class="ghost ref-pay" data-id="${esc(r.referred_telegram_id)}" data-sum="${esc(r.pending_amount)}">To'lash</button>`
          : ''}
        ${r.status === 'cancelled'
          ? `<button class="ghost ref-reactivate" data-id="${esc(r.referred_telegram_id)}">Tiklash</button>`
          : `<button class="ghost ref-cancel" data-id="${esc(r.referred_telegram_id)}">Bekor</button>`}
        <button class="ghost danger ref-delete" data-id="${esc(r.referred_telegram_id)}">Del</button>
      </td>
    </tr>`).join('')}</tbody></table>`;
}

async function loadReferrals() {
  try {
    const data = await api('admin-referrals');
    state.referrals = data.referrals || [];
    state.referralMeta = data;
  } catch {
    state.referrals = [];
    state.referralMeta = null;
  }
  renderReferrals();
}

async function loadUsers() {
  try {
    const data = await api('admin-users');
    state.users = data.users || [];
    renderUsers();
  } catch { state.users = []; }
}

async function loadSettings() {
  const data = await api('admin-settings');
  state.settings = data.settings || {};
  document.getElementById('sellerCardNumber').value = state.settings.seller_card_number || '';
  document.getElementById('sellerDisplayName').value = state.settings.seller_display_name || '';
  document.getElementById('adminTelegramId').value = state.settings.admin_telegram_id || '';
  document.getElementById('supportLink').value = state.settings.support_link || '';
  document.getElementById('settingsCashbackEnabled').checked = Boolean(state.settings.cashback_enabled);
  document.getElementById('settingsCashbackPercent').value = state.settings.cashback_percent ?? '';
  document.getElementById('settingsReferralBonus').value = state.settings.referral_fixed_bonus ?? '';
  document.getElementById('settingsReferralPercent').value = state.settings.referral_percent ?? '';
  document.getElementById('settingsMinTopup').value = state.settings.min_topup ?? '';
  document.getElementById('settingsWelcomeBonus').value = state.settings.welcome_bonus ?? 0;
  document.getElementById('settingsPaymentTimeout').value = state.settings.payment_timeout_minutes ?? 10;
  // Ustun bazada bo'lmasa (migratsiya qo'llanmagan) maydon o'chiq turadi:
  // aks holda saqlashda baza noma'lum ustunni rad etib, BUTUN sozlamalar saqlanmasdi.
  const customersBaseInput = document.getElementById('settingsCustomersBase');
  const hasCustomersBase = Object.prototype.hasOwnProperty.call(state.settings, 'public_customers_base');
  customersBaseInput.disabled = !hasCustomersBase;
  customersBaseInput.value = hasCustomersBase ? (state.settings.public_customers_base ?? 1000) : '';
  document.getElementById('settingsCustomersBaseHint').textContent = hasCustomersBase
    ? 'Saytdagi «mamnun mijoz» = shu son + bot orqali sotib olganlar (avtomatik qo\'shiladi).'
    : 'Avval migrations/2026-12-11_settings-public-customers-base.sql ni Supabase SQL Editor\'da ishga tushiring. Hozircha saytda 1000 + bot xaridorlari ko\'rsatiladi.';
  document.getElementById('settingsMaintenanceMode').checked = Boolean(state.settings.maintenance_mode);
  document.getElementById('settingsMaintenanceText').value = state.settings.maintenance_text || '';
  document.getElementById('welcomeText').value = state.settings.welcome_text || '';
  document.getElementById('contactText').value = state.settings.contact_text || '';
  document.getElementById('settingsGeneralTerms').value = state.settings.general_terms || '';
}

async function deleteItem(type, id) {
  if (!confirm('Rostdan ham o\'chirmoqchimisiz?')) return;
  await api('admin-data', { method: 'DELETE', body: JSON.stringify({ type, id }) });
  // Ilgari initApp() chaqirilardi — bitta o'chirish uchun 9 ta so'rov ketardi.
  // Kategoriya/reja o'zgarishi uchun loadData() yetarli.
  await loadData();
}

// Rol: owner — hamma narsa; operator — faqat operatsion bo'limlar. Server
// baribir tekshiradi, bu yerda faqat ko'rinish moslanadi.
function applyRole(role, username) {
  state.role = role || 'owner';
  document.body.dataset.role = state.role;
  const chip = document.getElementById('roleChip');
  if (chip) chip.textContent = state.role === 'owner' ? '👑 Egasi' : `👤 ${username || 'operator'}`;
  // Operator ommaviy xabar yubora olmaydi
  const typeSel = document.getElementById('messageType');
  if (typeSel) {
    [...typeSel.options].forEach((o) => { if (o.value !== 'individual') o.hidden = state.role !== 'owner'; });
    if (state.role !== 'owner') typeSel.value = 'individual';
  }
  // Operator ochib qo'ygan egasi bo'limida qolib ketmasin
  const active = document.querySelector('.nav-link.active');
  if (state.role !== 'owner' && active?.classList.contains('owner-only')) switchView('dashboard');
}

async function initApp() {
  document.getElementById('loginError').textContent = '';
  const session = await fetch('/api/admin-session');
  if (!session.ok) {
    document.body.classList.remove('authed');
    document.getElementById('loginView').hidden = false;
    document.getElementById('appView').hidden = true;
    return;
  }
  let info = {};
  try { info = await session.json(); } catch { /* eski javob */ }
  applyRole(info.role, info.username);
  document.body.classList.add('authed');
  document.getElementById('loginView').hidden = true;
  document.getElementById('appView').hidden = false;
  const loaders = [loadDashboard(), loadData(), loadReviews(), loadUsers(), loadLeads(), loadBroadcasts(), loadSubscriptions(), loadSupportCount()];
  // Yangi murojaatlar nishoni minutiga bir yangilanadi
  clearInterval(supportCountTimer);
  supportCountTimer = setInterval(() => loadSupportCount(), 60000);
  if (state.role === 'owner') loaders.push(loadSettings(), loadBanners(), loadPromos(), loadFaq(), loadReferrals(), loadAdmins());
  await Promise.all(loaders);
}

// --- Operatorlar (faqat egasi) ---
function renderAdmins(list = []) {
  const root = document.getElementById('adminsList');
  if (!root) return;
  if (!list.length) {
    root.innerHTML = '<p class="detail-empty">Operator yo\'q. Pastdagi forma orqali qo\'shing.</p>';
    return;
  }
  root.innerHTML = `<table><thead><tr><th>Login</th><th>Rol</th><th>Holat</th><th>Oxirgi kirish</th><th></th></tr></thead><tbody>${list.map((a) => `
    <tr>
      <td><strong>${esc(a.username)}</strong>${a.telegram_id ? ` <span class="hint">(${esc(a.telegram_id)})</span>` : ''}</td>
      <td>${esc(a.role)}</td>
      <td><span class="badge">${a.is_active ? 'Faol' : 'O\'chirilgan'}</span></td>
      <td>${dt(a.last_login_at)}</td>
      <td>
        <button class="ghost admin-act" data-action="set-password" data-id="${esc(a.id)}">Parol</button>
        <button class="ghost admin-act" data-action="set-active" data-id="${esc(a.id)}" data-active="${a.is_active ? '0' : '1'}">${a.is_active ? 'O\'chirish' : 'Yoqish'}</button>
        <button class="ghost danger admin-act" data-action="delete" data-id="${esc(a.id)}">Del</button>
      </td>
    </tr>`).join('')}</tbody></table>`;
}
async function loadAdmins() {
  try {
    const data = await api('admin-admins');
    renderAdmins(data.admins || []);
  } catch (error) {
    const root = document.getElementById('adminsList');
    if (root) root.innerHTML = `<p class="detail-empty">${esc(error.message || 'Yuklanmadi')}</p>`;
  }
}
onSubmit('adminForm', async () => {
  const msg = document.getElementById('adminFormMsg');
  const res = await api('admin-admins', {
    method: 'POST',
    body: JSON.stringify({
      action: 'create',
      username: document.getElementById('adminUsername').value,
      password: document.getElementById('adminPassword').value,
      telegram_id: document.getElementById('adminTelegramId').value || null,
    }),
  });
  msg.textContent = `Operator qo'shildi: ${res.admin?.username || ''}. Login va parolni unga bering.`;
  document.getElementById('adminUsername').value = '';
  document.getElementById('adminPassword').value = '';
  document.getElementById('adminTelegramId').value = '';
  await loadAdmins();
});
document.getElementById('adminsList')?.addEventListener('click', async (event) => {
  const btn = event.target.closest('.admin-act');
  if (!btn) return;
  const action = btn.dataset.action;
  const body = { action, id: btn.dataset.id };
  if (action === 'set-password') {
    const pwd = prompt('Yangi parol (kamida 6 belgi):');
    if (!pwd) return;
    body.password = pwd;
  } else if (action === 'set-active') {
    body.is_active = btn.dataset.active === '1';
  } else if (action === 'delete' && !confirm('Operator o\'chirilsinmi?')) {
    return;
  }
  try {
    await api('admin-admins', { method: 'POST', body: JSON.stringify(body) });
    await loadAdmins();
  } catch (error) {
    alert(error.message);
  }
});

// --- Image upload helper ---
function setupImageUpload(fileInputId, urlInputId, previewId, uploadBtnId) {
  const fileInput = document.getElementById(fileInputId);
  const urlInput = document.getElementById(urlInputId);
  const preview = document.getElementById(previewId);
  const btn = document.getElementById(uploadBtnId);

  const row = urlInput?.closest('.image-upload-row');

  async function handleFile(file) {
    if (!file) return;
    btn.disabled = true;
    btn.textContent = '...';
    try {
      const url = await uploadImage(file);
      urlInput.value = url;
      preview.src = url;
      preview.style.display = 'block';
    } catch (err) {
      alert(err.message);
    } finally {
      btn.disabled = false;
      btn.textContent = 'Yuklash';
      fileInput.value = '';
    }
  }

  btn?.addEventListener('click', () => fileInput.click());
  urlInput?.addEventListener('input', () => {
    if (urlInput.value) { preview.src = urlInput.value; preview.style.display = 'block'; }
    else { preview.style.display = 'none'; }
  });
  fileInput?.addEventListener('change', () => handleFile(fileInput.files[0]));

  // Drag-and-drop
  if (row) {
    ['dragover', 'dragenter'].forEach((ev) => row.addEventListener(ev, (e) => {
      e.preventDefault();
      row.classList.add('dragover');
    }));
    ['dragleave', 'dragend', 'drop'].forEach((ev) => row.addEventListener(ev, () => row.classList.remove('dragover')));
    row.addEventListener('drop', (e) => {
      e.preventDefault();
      const file = e.dataTransfer?.files?.[0];
      if (file) handleFile(file);
    });
  }
}

// Forma yuborishdagi xatolar ilgari jimgina yo'qolardi (unhandled rejection) —
// admin saqlanmaganini bilmay qolardi. Bu o'ram xatoni ko'rsatadi va ikki marta
// bosishdan saqlaydi.
function onSubmit(formId, handler) {
  document.getElementById(formId)?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const btn = event.currentTarget.querySelector('button[type="submit"]');
    if (btn) btn.disabled = true;
    try {
      await handler(event);
    } catch (error) {
      alert(error.message || 'Xatolik yuz berdi');
    } finally {
      if (btn) btn.disabled = false;
    }
  });
}

// --- Login ---
document.getElementById('loginForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  try {
    await api('admin-login', {
      method: 'POST',
      body: JSON.stringify({
        username: document.getElementById('loginUsername')?.value.trim() || '',
        password: document.getElementById('password').value,
      }),
    });
    document.getElementById('password').value = '';
    await initApp();
  } catch (error) {
    document.getElementById('loginError').textContent = error.message;
  }
});

document.getElementById('logoutButton').addEventListener('click', async () => {
  await api('admin-logout');
  await initApp();
});

document.querySelectorAll('.nav-link').forEach((button) => button.addEventListener('click', () => {
  switchView(button.dataset.view);
  const title = document.getElementById('topbarTitle');
  if (title) title.textContent = button.textContent.trim();
  closeSidebar();
  // Og'ir hisobotlar faqat bo'lim ochilganda yuklanadi
  if (button.dataset.view === 'wallet') loadWallet();
  if (button.dataset.view === 'audit') loadAudit();
  if (button.dataset.view === 'support') loadSupport();
}));
document.getElementById('newCategoryButton').addEventListener('click', () => fillCategoryForm());
document.getElementById('newPlanButton').addEventListener('click', () => fillPlanForm());
document.getElementById('categoryReset').addEventListener('click', () => fillCategoryForm());
document.getElementById('planReset').addEventListener('click', () => fillPlanForm());

// Categories
document.getElementById('categoriesList').addEventListener('click', (event) => {
  const editButton = event.target.closest('.edit-category');
  if (editButton) {
    const item = state.categories.find((entry) => entry.id === editButton.dataset.id);
    fillCategoryForm(item);
    return;
  }
  const deleteButton = event.target.closest('.delete-item');
  if (deleteButton) {
    deleteItem(deleteButton.dataset.type, deleteButton.dataset.id).catch((error) => alert(error.message));
  }
});

// Leadlar
document.getElementById('leadsRefresh')?.addEventListener('click', () => {
  loadLeads().catch(() => {});
});
document.getElementById('leadsList')?.addEventListener('click', async (event) => {
  const doneBtn = event.target.closest('.lead-done');
  const reopenBtn = event.target.closest('.lead-reopen');
  const deleteBtn = event.target.closest('.lead-delete');
  try {
    if (doneBtn) {
      await api('admin-leads', { method: 'POST', body: JSON.stringify({ action: 'done', id: doneBtn.dataset.id }) });
    } else if (reopenBtn) {
      await api('admin-leads', { method: 'POST', body: JSON.stringify({ action: 'reopen', id: reopenBtn.dataset.id }) });
    } else if (deleteBtn) {
      if (!confirm('Leadni o\'chirasizmi?')) return;
      await api('admin-leads', { method: 'POST', body: JSON.stringify({ action: 'delete', id: deleteBtn.dataset.id }) });
    } else {
      return;
    }
    await loadLeads();
  } catch (error) {
    alert(error.message);
  }
});

// Referallar
document.getElementById('referralsRefresh')?.addEventListener('click', () => {
  loadReferrals().catch(() => {});
});
document.getElementById('referralsList')?.addEventListener('click', async (event) => {
  const payBtn = event.target.closest('.ref-pay');
  const cancelBtn = event.target.closest('.ref-cancel');
  const reactivateBtn = event.target.closest('.ref-reactivate');
  const deleteBtn = event.target.closest('.ref-delete');
  try {
    if (payBtn) {
      if (!confirm(`Kutilayotgan ${payBtn.dataset.sum} UZS bonus referrer balansiga to'lansinmi?`)) return;
      payBtn.disabled = true;
      const res = await api('admin-referrals', { method: 'POST', body: JSON.stringify({ action: 'pay-pending', referred_telegram_id: payBtn.dataset.id }) });
      alert(res.paid > 0 ? `To'landi: ${Number(res.amount).toLocaleString('uz-UZ')} UZS (${res.paid} ta buyurtma)` : (res.message || 'To\'lanadigan buyurtma topilmadi'));
    } else if (cancelBtn) {
      if (!confirm('Bu referal bekor qilinsinmi? Keyingi xaridlaridan bonus to\'lanmaydi.')) return;
      await api('admin-referrals', { method: 'POST', body: JSON.stringify({ action: 'cancel', referred_telegram_id: cancelBtn.dataset.id }) });
    } else if (reactivateBtn) {
      await api('admin-referrals', { method: 'POST', body: JSON.stringify({ action: 'reactivate', referred_telegram_id: reactivateBtn.dataset.id }) });
    } else if (deleteBtn) {
      if (!confirm('Referal yozuvi o\'chirilsinmi? (To\'lov tarixi saqlanib qoladi)')) return;
      await api('admin-referrals', { method: 'POST', body: JSON.stringify({ action: 'delete', referred_telegram_id: deleteBtn.dataset.id }) });
    } else {
      return;
    }
    await loadReferrals();
  } catch (error) {
    alert(error.message);
  }
});

// Plans
document.getElementById('plansList').addEventListener('click', (event) => {
  const editButton = event.target.closest('.edit-plan');
  if (editButton) {
    const item = state.plans.find((entry) => entry.id === editButton.dataset.id);
    fillPlanForm(item);
    return;
  }
  const deleteButton = event.target.closest('.delete-item');
  if (deleteButton) {
    deleteItem(deleteButton.dataset.type, deleteButton.dataset.id).catch((error) => alert(error.message));
  }
});

onSubmit('categoryForm', async () => {
  const item = {
    id: document.getElementById('categoryId').value || undefined,
    name: document.getElementById('categoryName').value,
    slug: document.getElementById('categorySlug').value,
    button_label: document.getElementById('categoryButtonLabel').value,
    sort_order: Number(document.getElementById('categorySortOrder').value || 1),
    description: document.getElementById('categoryDescription').value,
    is_active: document.getElementById('categoryIsActive').checked,
  };
  await api('admin-data', { method: item.id ? 'PUT' : 'POST', body: JSON.stringify({ type: 'category', item }) });
  fillCategoryForm();
  await loadData();
});

onSubmit('planForm', async () => {
  const item = {
    id: document.getElementById('planId').value || undefined,
    category_id: document.getElementById('planCategoryId').value,
    parent_plan_id: document.getElementById('planParentPlanId').value || null,
    name: document.getElementById('planName').value,
    slug: document.getElementById('planSlug').value,
    button_label: document.getElementById('planButtonLabel').value,
    price: Number(document.getElementById('planPrice').value || 0),
    old_price: document.getElementById('planOldPrice').value ? Number(document.getElementById('planOldPrice').value) : null,
    cost_price: document.getElementById('planCostPrice').value === '' ? null : Number(document.getElementById('planCostPrice').value),
    official_price: document.getElementById('planOfficialPrice').value ? Number(document.getElementById('planOfficialPrice').value) : null,
    is_popular: document.getElementById('planIsPopular').checked,
    tags: document.getElementById('planTags').value ? document.getElementById('planTags').value.split(',').map((t) => t.trim()).filter(Boolean) : [],
    delivery_type: document.getElementById('planDeliveryType').value,
    currency: document.getElementById('planCurrency').value,
    duration: document.getElementById('planDuration').value,
    sort_order: Number(document.getElementById('planSortOrder').value || 1),
    image_url: document.getElementById('planImageUrl').value || null,
    warranty_text: document.getElementById('planWarrantyText').value,
    rules_text: document.getElementById('planRulesText').value,
    description: document.getElementById('planDescription').value,
    how_it_works_text: document.getElementById('planHowItWorksText').value,
    payment_instructions: document.getElementById('planPaymentInstructions').value,
    delivery_instructions: document.getElementById('planDeliveryInstructions').value,
    is_active: document.getElementById('planIsActive').checked,
    is_bundle: document.getElementById('planIsBundle').checked,
    bundle_items: bundleRowsValue(),
  };
  if (item.is_bundle && item.bundle_items.length < 2) {
    alert('To\'plamda kamida 2 ta obuna bo\'lishi kerak.');
    return;
  }
  const saved = await api('admin-data', { method: item.id ? 'PUT' : 'POST', body: JSON.stringify({ type: 'plan', item }) });
  if (saved?.warning) alert(saved.warning);
  fillPlanForm();
  await loadData();
});

// Settings
onSubmit('settingsForm', async () => {
  await api('admin-settings', {
    method: 'PUT',
    body: JSON.stringify({
      seller_card_number: document.getElementById('sellerCardNumber').value,
      seller_display_name: document.getElementById('sellerDisplayName').value,
      admin_telegram_id: document.getElementById('adminTelegramId').value,
      support_link: document.getElementById('supportLink').value,
      cashback_enabled: document.getElementById('settingsCashbackEnabled').checked,
      cashback_percent: document.getElementById('settingsCashbackPercent').value ? Number(document.getElementById('settingsCashbackPercent').value) : null,
      referral_fixed_bonus: document.getElementById('settingsReferralBonus').value ? Number(document.getElementById('settingsReferralBonus').value) : null,
      referral_percent: document.getElementById('settingsReferralPercent').value ? Number(document.getElementById('settingsReferralPercent').value) : null,
      min_topup: document.getElementById('settingsMinTopup').value ? Number(document.getElementById('settingsMinTopup').value) : null,
      welcome_bonus: Number(document.getElementById('settingsWelcomeBonus').value || 0),
      payment_timeout_minutes: Math.min(180, Math.max(1, Number(document.getElementById('settingsPaymentTimeout').value || 10))),
      ...(document.getElementById('settingsCustomersBase').disabled
        ? {}
        : { public_customers_base: Math.max(0, Math.floor(Number(document.getElementById('settingsCustomersBase').value || 0))) }),
      maintenance_mode: document.getElementById('settingsMaintenanceMode').checked,
      maintenance_text: document.getElementById('settingsMaintenanceText').value || null,
      welcome_text: document.getElementById('welcomeText').value,
      contact_text: document.getElementById('contactText').value,
      general_terms: document.getElementById('settingsGeneralTerms').value,
    }),
  });
  await loadSettings();
});

// --- Banners ---
document.getElementById('newBannerButton')?.addEventListener('click', () => fillBannerForm());
document.getElementById('bannerReset')?.addEventListener('click', () => fillBannerForm());
onSubmit('bannerForm', async () => {
  const item = {
    id: document.getElementById('bannerId').value || undefined,
    title: document.getElementById('bannerTitle').value,
    subtitle: document.getElementById('bannerSubtitle').value || null,
    btn_text: document.getElementById('bannerBtnText').value || null,
    link: document.getElementById('bannerLink').value || null,
    gradient: document.getElementById('bannerGradient').value || null,
    image_url: document.getElementById('bannerImageUrl').value || null,
    sort_order: Number(document.getElementById('bannerSortOrder').value || 1),
    is_active: document.getElementById('bannerIsActive').checked,
  };
  await api('admin-banners', { method: item.id ? 'PUT' : 'POST', body: JSON.stringify(item) });
  fillBannerForm();
  await loadBanners();
});
document.getElementById('bannersList')?.addEventListener('click', async (event) => {
  const editBtn = event.target.closest('.edit-banner');
  if (editBtn) {
    fillBannerForm(state.banners.find((b) => b.id === editBtn.dataset.id));
    return;
  }
  const delBtn = event.target.closest('.delete-banner');
  if (delBtn && confirm('Banner o\'chirilsinmi?')) {
    await api('admin-banners', { method: 'DELETE', body: JSON.stringify({ id: delBtn.dataset.id }) });
    await loadBanners();
  }
});

// --- Promos ---
document.getElementById('newPromoButton')?.addEventListener('click', () => fillPromoForm());
document.getElementById('promoReset')?.addEventListener('click', () => fillPromoForm());
document.getElementById('promoForm')?.addEventListener('submit', async (event) => {
  event.preventDefault();
  const item = {
    id: document.getElementById('promoId').value || undefined,
    code: document.getElementById('promoCode').value,
    discount_type: document.getElementById('promoDiscountType').value,
    discount_value: Number(document.getElementById('promoDiscountValue').value || 0),
    min_order_amount: Number(document.getElementById('promoMinOrder').value || 0),
    max_uses: document.getElementById('promoMaxUses').value ? Number(document.getElementById('promoMaxUses').value) : null,
    expires_at: document.getElementById('promoExpiresAt').value || null,
    plan_ids: [...(document.getElementById('promoPlanIds')?.selectedOptions || [])].map((o) => o.value),
    is_one_time: document.getElementById('promoIsOneTime').checked,
    is_active: document.getElementById('promoIsActive').checked,
  };
  try {
    await api('admin-promos', { method: item.id ? 'PUT' : 'POST', body: JSON.stringify(item) });
    fillPromoForm();
    await loadPromos();
  } catch (err) { alert(err.message); }
});
document.getElementById('promosList')?.addEventListener('click', async (event) => {
  const usageBtn = event.target.closest('.promo-usage');
  if (usageBtn) {
    openPromoUsage(usageBtn.dataset.code).catch((e) => alert(e.message));
    return;
  }
  const editBtn = event.target.closest('.edit-promo');
  if (editBtn) {
    fillPromoForm(state.promos.find((p) => p.id === editBtn.dataset.id));
    return;
  }
  const delBtn = event.target.closest('.delete-promo');
  if (delBtn && confirm('Promokod o\'chirilsinmi?')) {
    await api('admin-promos', { method: 'DELETE', body: JSON.stringify({ id: delBtn.dataset.id }) });
    await loadPromos();
  }
});

// --- Reviews ---
document.getElementById('reloadReviewsButton')?.addEventListener('click', () => loadReviews());
document.getElementById('reviewStatusFilter')?.addEventListener('change', () => renderReviews());
document.getElementById('reviewsList')?.addEventListener('click', async (event) => {
  const btn = event.target.closest('.review-action');
  if (!btn) return;
  await api('admin-reviews', { method: 'POST', body: JSON.stringify({ action: btn.dataset.action, id: btn.dataset.id }) });
  await loadReviews();
});

// --- FAQ ---
document.getElementById('newFaqButton')?.addEventListener('click', () => fillFaqForm());
document.getElementById('faqReset')?.addEventListener('click', () => fillFaqForm());
onSubmit('faqForm', async () => {
  const item = {
    id: document.getElementById('faqId').value || undefined,
    question: document.getElementById('faqQuestion').value,
    answer: document.getElementById('faqAnswer').value,
    sort_order: Number(document.getElementById('faqSortOrder').value || 1),
    is_active: document.getElementById('faqIsActive').checked,
  };
  await api('admin-faq', { method: item.id ? 'PUT' : 'POST', body: JSON.stringify(item) });
  fillFaqForm();
  await loadFaq();
});
document.getElementById('faqList')?.addEventListener('click', async (event) => {
  const editBtn = event.target.closest('.edit-faq');
  if (editBtn) {
    fillFaqForm(state.faq.find((f) => f.id === editBtn.dataset.id));
    return;
  }
  const delBtn = event.target.closest('.delete-faq');
  if (delBtn && confirm('Savol o\'chirilsinmi?')) {
    await api('admin-faq', { method: 'DELETE', body: JSON.stringify({ id: delBtn.dataset.id }) });
    await loadFaq();
  }
  const moveBtn = event.target.closest('.faq-move');
  if (moveBtn) {
    await api('admin-faq', { method: 'POST', body: JSON.stringify({ action: 'reorder', id: moveBtn.dataset.id, dir: moveBtn.dataset.dir }) });
    await loadFaq();
  }
});

// --- Users ---
document.getElementById('reloadUsersButton')?.addEventListener('click', () => loadUsers());
document.getElementById('userSearch')?.addEventListener('input', (e) => {
  state.usersShown = 100; // yangi qidiruvda ro'yxat boshidan boshlansin
  renderUsers(e.target.value);
});
document.getElementById('usersLoadMore')?.addEventListener('click', () => {
  state.usersShown += 100;
  renderUsers(document.getElementById('userSearch')?.value || '');
});
['userFilter', 'userSort', 'userShowNoPhone'].forEach((id) => {
  document.getElementById(id)?.addEventListener('change', () => {
    state.usersShown = 100;
    renderUsers(document.getElementById('userSearch')?.value || '');
  });
});

// Foydalanuvchi kartochkasi: admin izohi va teglar
document.getElementById('userNoteSave')?.addEventListener('click', async () => {
  if (!currentUserId) return;
  const msg = document.getElementById('userNoteMsg');
  const btn = document.getElementById('userNoteSave');
  btn.disabled = true;
  try {
    const res = await api('admin-users', {
      method: 'POST',
      body: JSON.stringify({
        action: 'update-note',
        telegram_id: currentUserId,
        admin_note: document.getElementById('userNote').value,
        tags: document.getElementById('userTags').value,
      }),
    });
    document.getElementById('userTags').value = (res.tags || []).join(', ');
    msg.style.color = 'var(--success, #16a34a)';
    msg.textContent = 'Saqlandi';
    const u = state.users.find((x) => String(x.telegram_id) === String(currentUserId));
    if (u) { u.admin_note = res.admin_note; u.tags = res.tags || []; }
    renderUsers(document.getElementById('userSearch')?.value || '');
  } catch (error) {
    msg.style.color = 'var(--danger)';
    msg.textContent = error.message || 'Xatolik';
  } finally {
    btn.disabled = false;
  }
});
document.getElementById('userModalMsg')?.addEventListener('click', () => {
  if (!currentUserId) return;
  document.getElementById('userModal').hidden = true;
  switchView('messages');
  document.getElementById('messageType').value = 'individual';
  document.getElementById('messageTelegramId').value = currentUserId;
  syncMessageForm();
});

// --- Guruhga pul qo'shish ---
// "Hamma" — eski credit-all; boshqa guruhlar (ommaviy xabar segmentlari yoki
// teg) — credit-segment. Har oyna ochilganda yangi request_id: tarmoq xatosidan
// keyin qayta bosilsa server uni takror deb rad etadi, pul ikki marta qo'shilmaydi.
let creditRequestId = '';
let creditPreviewCount = null;
let creditPreviewTimer = null;

function newCreditRequestId() {
  return (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`).replace(/[^A-Za-z0-9-]/g, '');
}

function creditGroupBody() {
  const segment = document.getElementById('creditGroup').value;
  return { segment, tag: document.getElementById('creditTag').value.trim() };
}

function renderCreditPreview() {
  const el = document.getElementById('creditPreview');
  const amount = Number(document.getElementById('creditAllAmount').value || 0);
  if (creditPreviewCount === null) { el.textContent = ''; return; }
  el.textContent = `👥 ${creditPreviewCount} ta foydalanuvchi`
    + (amount > 0 ? ` · jami ${money(amount * creditPreviewCount)} UZS` : '');
}

async function refreshCreditPreview() {
  const { segment, tag } = creditGroupBody();
  document.getElementById('creditTagWrap').hidden = segment !== 'tag';
  creditPreviewCount = null;
  const el = document.getElementById('creditPreview');
  if (segment === 'all') {
    // Hamma: ro'yxatdagi bloklanmaganlar (taxminiy — server aniq sanaydi)
    creditPreviewCount = state.users.filter((u) => !u.is_blocked).length;
    renderCreditPreview();
    return;
  }
  if (segment === 'tag' && !tag) { el.textContent = 'Teg kiriting'; return; }
  el.textContent = 'Sanalmoqda…';
  try {
    const res = await api('admin-users', { method: 'POST', body: JSON.stringify({ action: 'credit-segment', preview: true, segment, tag }) });
    creditPreviewCount = Number(res.count || 0);
    renderCreditPreview();
  } catch (error) {
    el.textContent = error.message || 'Sanab bo\'lmadi';
  }
}

async function fillCreditGroups() {
  if (!state.broadcastSegments) {
    try {
      const data = await api('admin-messages');
      state.broadcastSegments = data.segments || null;
    } catch { /* segmentlarsiz ham "Hamma" va "Teg" ishlaydi */ }
  }
  const segs = Object.entries(state.broadcastSegments || {}).filter(([k]) => k !== 'all');
  document.getElementById('creditGroup').innerHTML = [
    '<option value="all">Hamma (bloklanmaganlar)</option>',
    ...segs.map(([k, v]) => `<option value="${esc(k)}">${esc(v)}</option>`),
    '<option value="tag">Teg bo\'yicha…</option>',
  ].join('');
}

bindModal('creditAllModal', 'creditAllClose');
document.getElementById('creditAllButton')?.addEventListener('click', async () => {
  document.getElementById('creditAllAmount').value = '';
  document.getElementById('creditAllReason').value = '';
  document.getElementById('creditTag').value = '';
  document.getElementById('creditAllMsg').textContent = '';
  creditRequestId = newCreditRequestId();
  document.getElementById('creditAllModal').hidden = false;
  await fillCreditGroups();
  refreshCreditPreview();
});
document.getElementById('creditGroup')?.addEventListener('change', () => refreshCreditPreview());
document.getElementById('creditTag')?.addEventListener('input', () => {
  clearTimeout(creditPreviewTimer);
  creditPreviewTimer = setTimeout(refreshCreditPreview, 400);
});
document.getElementById('creditAllAmount')?.addEventListener('input', renderCreditPreview);
document.getElementById('creditAllSubmit')?.addEventListener('click', async () => {
  const btn = document.getElementById('creditAllSubmit');
  const msg = document.getElementById('creditAllMsg');
  const amount = Number(document.getElementById('creditAllAmount').value || 0);
  const reason = document.getElementById('creditAllReason').value.trim();
  const { segment, tag } = creditGroupBody();
  if (!(amount > 0)) {
    msg.style.color = 'var(--danger)';
    msg.textContent = 'Summa kiriting';
    return;
  }
  const groupName = document.getElementById('creditGroup').selectedOptions[0]?.textContent || '';
  const who = segment === 'tag' ? `"${tag}" tegli` : `"${groupName}" guruhidagi`;
  const count = creditPreviewCount !== null ? ` (${creditPreviewCount} ta, jami ${money(amount * creditPreviewCount)} UZS)` : '';
  // Qaytarib bo'lmaydigan amal — aniq tasdiq so'raymiz.
  if (!confirm(`${who} bloklanmagan foydalanuvchilar balansiga ${money(amount)} UZS qo'shilsinmi${count}? Bu amalni orqaga qaytarib bo'lmaydi.`)) return;

  btn.disabled = true;
  msg.style.color = '';
  msg.textContent = 'Bajarilmoqda…';
  try {
    const body = segment === 'all'
      ? { action: 'credit-all', amount, reason }
      : { action: 'credit-segment', segment, tag, amount, reason, request_id: creditRequestId };
    const res = await api('admin-users', { method: 'POST', body: JSON.stringify(body) });
    msg.style.color = 'var(--success, #16a34a)';
    msg.textContent = res.message || 'Bajarildi';
    creditRequestId = newCreditRequestId(); // keyingi amal — yangi ID
    await loadUsers();
  } catch (error) {
    msg.style.color = 'var(--danger)';
    msg.textContent = error.message || 'Xatolik';
  } finally {
    btn.disabled = false;
  }
});
document.getElementById('usersList')?.addEventListener('click', async (event) => {
  const detailBtn = event.target.closest('.user-detail');
  if (detailBtn) {
    openUserModal(detailBtn.dataset.id).catch((e) => alert(e.message));
    return;
  }
  const actionBtn = event.target.closest('.user-action');
  if (actionBtn) {
    await api('admin-users', { method: 'POST', body: JSON.stringify({ action: actionBtn.dataset.action, telegram_id: actionBtn.dataset.id }) });
    await loadUsers();
    return;
  }
  const msgBtn = event.target.closest('.user-msg');
  if (msgBtn) {
    switchView('messages');
    document.getElementById('messageType').value = 'individual';
    document.getElementById('messageTelegramId').value = msgBtn.dataset.id;
    syncMessageForm();
  }
});

// --- Foydalanuvchi tafsilotlari modali (FIX 6): balans + xaridlar + balans tarixi ---
let currentUserId = null;
const PURCHASE_STATUS = { completed: 'Tasdiqlangan', approved: 'Tasdiqlangan', payment_detected: 'Kutilmoqda', delivering: 'Yetkazilmoqda', waiting_payment: 'Kutilmoqda', pending_payment: 'Kutilmoqda', payment_uploaded: 'Tekshirilmoqda', checking: 'Tekshirilmoqda', rejected: 'Bekor qilingan', expired: 'Muddat tugagan', cancelled: 'Bekor qilingan', failed: 'Xato' };

function renderUserDetail(data) {
  document.getElementById('userBalance').textContent = Number(data.balance || 0).toLocaleString('uz-UZ');
  const spentEl = document.getElementById('userTotalSpent');
  if (spentEl) spentEl.textContent = `${money(data.total_spent || 0)} UZS · ${Number(data.paid_purchases || 0)} ta to'langan xarid`;
  const purchases = data.purchases || [];
  document.getElementById('userPurchases').innerHTML = purchases.length
    ? `<table><thead><tr><th>Sana</th><th>№</th><th>Obuna</th><th>Narx</th><th>Status</th><th>Promo</th></tr></thead><tbody>${purchases.map((p) => `<tr><td>${dt(p.created_at)}</td><td>${esc(p.order_number || '-')}</td><td>${esc(p.plan_name)}</td><td>${money(p.amount)}</td><td><span class="badge">${esc(PURCHASE_STATUS[p.status] || p.status)}</span></td><td>${esc(p.promo_code || '-')}</td></tr>`).join('')}</tbody></table>`
    : '<p style="padding:10px">Xaridlar yo\'q</p>';
  const hist = data.balanceHistory || [];
  document.getElementById('userBalanceHistory').innerHTML = hist.length
    ? `<table><thead><tr><th>Sana</th><th>Tur</th><th>Summa</th><th>Izoh</th></tr></thead><tbody>${hist.map((h) => `<tr><td>${dt(h.created_at)}</td><td>${esc(h.type)}</td><td>${money(h.amount)}</td><td>${esc(h.description || '-')}</td></tr>`).join('')}</tbody></table>`
    : '<p style="padding:10px">Balans tarixi yo\'q</p>';
}

async function openUserModal(userId) {
  currentUserId = userId;
  // Boshqa modal (buyurtma/inventar/promokod) ichidan ochilganda u yopiladi —
  // aks holda DOM tartibi tufayli kartochka orqada qolib ketadi.
  ['promoUsageModal', 'invDetailModal', 'orderDetailModal'].forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.hidden = true;
  });
  document.getElementById('userModalTitle').textContent = `Foydalanuvchi ${userId}`;
  document.getElementById('balanceMsg').textContent = '';
  document.getElementById('balanceAmount').value = '';
  document.getElementById('balanceReason').value = '';
  document.getElementById('userPurchases').innerHTML = '';
  document.getElementById('userTotalSpent').textContent = '…';
  document.getElementById('userBalanceHistory').innerHTML = '';
  document.getElementById('userModal').hidden = false;
  document.getElementById('userNote').value = '';
  document.getElementById('userTags').value = '';
  document.getElementById('userNoteMsg').textContent = '';
  const data = await api(`admin-users?user_id=${encodeURIComponent(userId)}`);
  const u = data.user || { telegram_id: userId };
  document.getElementById('userNote').value = u.admin_note || '';
  document.getElementById('userTags').value = (u.tags || []).join(', ');
  document.getElementById('userModalTitle').textContent = [
    userLabel(u),
    u.full_name && u.username ? u.full_name : null,
    u.phone || 'raqam yo\'q',
    `ID ${u.telegram_id}`,
    u.is_blocked ? '🚫 bloklangan' : null,
  ].filter(Boolean).join(' · ');
  renderUserDetail(data);
}

// Har qanday jadvaldagi foydalanuvchi havolasi → kartochka
document.addEventListener('click', (event) => {
  const link = event.target.closest('.user-link');
  if (!link) return;
  event.preventDefault();
  openUserModal(link.dataset.id).catch((e) => alert(e.message));
});

async function adjustBalance(direction) {
  if (!currentUserId) return;
  const msg = document.getElementById('balanceMsg');
  const amount = Number(document.getElementById('balanceAmount').value || 0);
  if (!(amount > 0)) { msg.style.color = 'var(--danger)'; msg.textContent = 'Summa kiriting'; return; }
  const reason = document.getElementById('balanceReason').value;
  try {
    const res = await api('admin-users', { method: 'POST', body: JSON.stringify({ action: 'adjust-balance', telegram_id: currentUserId, amount, direction, reason }) });
    msg.style.color = 'var(--success, #16a34a)';
    msg.textContent = `Yangi balans: ${Number(res.balance || 0).toLocaleString('uz-UZ')} UZS`;
    document.getElementById('balanceAmount').value = '';
    document.getElementById('balanceReason').value = '';
    renderUserDetail(await api(`admin-users?user_id=${encodeURIComponent(currentUserId)}`));
    await loadUsers();
  } catch (e) {
    msg.style.color = 'var(--danger)';
    msg.textContent = e.message;
  }
}

document.getElementById('userModalClose')?.addEventListener('click', () => { document.getElementById('userModal').hidden = true; });
document.getElementById('userModal')?.addEventListener('click', (e) => { if (e.target.id === 'userModal') document.getElementById('userModal').hidden = true; });
document.getElementById('balanceAdd')?.addEventListener('click', () => adjustBalance('add'));
document.getElementById('balanceSub')?.addEventListener('click', () => adjustBalance('subtract'));

// --- Umumiy modal yopish: ✕ tugmasi, fon bosilishi va Escape ---
function bindModal(modalId, closeId) {
  const modal = document.getElementById(modalId);
  if (!modal) return;
  const close = () => { modal.hidden = true; };
  document.getElementById(closeId)?.addEventListener('click', close);
  modal.addEventListener('click', (e) => { if (e.target === modal) close(); });
}
bindModal('promoUsageModal', 'promoUsageClose');
bindModal('invDetailModal', 'invDetailClose');
bindModal('orderDetailModal', 'orderDetailClose');
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  ['userModal', 'promoUsageModal', 'invDetailModal', 'orderDetailModal'].forEach((id) => {
    const el = document.getElementById(id);
    if (el && !el.hidden) el.hidden = true;
  });
});

// --- Promokod batafsil: kim, qancha to'lab ishlatgan ---
const PROMO_PAID_HINT = 'Jamlanmaga faqat to\'langan buyurtmalar (approved/completed) kiradi.';

async function openPromoUsage(code) {
  const modal = document.getElementById('promoUsageModal');
  document.getElementById('promoUsageTitle').textContent = `Promokod: ${code}`;
  document.getElementById('promoUsageSummary').innerHTML = '';
  document.getElementById('promoUsageList').innerHTML = '<p class="detail-empty">Yuklanmoqda…</p>';
  modal.hidden = false;

  try {
    const data = await api(`admin-promos?usage=${encodeURIComponent(code)}`);
    const sum = data.summary || { total: 0, paid: 0, revenue: 0, discount_total: 0, unique_users: 0 };
    document.getElementById('promoUsageSummary').innerHTML = [
      cell('Jami ishlatilgan', `${sum.total} marta`),
      cell('To\'langan', `${sum.paid} ta`),
      cell('Tushum', `${money(sum.revenue)} UZS`),
      cell('Berilgan chegirma', `${money(sum.discount_total)} UZS`),
      cell('Turli mijoz', `${sum.unique_users} ta`),
    ].join('');

    const rows = data.orders || [];
    document.getElementById('promoUsageList').innerHTML = rows.length
      ? `<div class="table-card"><table><thead><tr><th>Sana</th><th>№</th><th>Mijoz</th><th>Obuna</th><th>To'lagan</th><th>Chegirma</th><th>Status</th></tr></thead><tbody>${rows.map((o) => `
        <tr>
          <td>${dt(o.created_at)}</td>
          <td>${esc(o.order_number)}</td>
          <td>${userLinkHtml(o.user_telegram_id, userLabel(o))}${o.username ? ` <span class="hint">(${esc(o.user_telegram_id)})</span>` : ''}</td>
          <td>${esc(o.plan_name)}</td>
          <td>${money(o.amount)}</td>
          <td>${Number(o.discount_amount || 0) > 0 ? `−${money(o.discount_amount)}` : '-'}</td>
          <td><span class="badge">${esc(PURCHASE_STATUS[o.status] || o.status)}</span></td>
        </tr>`).join('')}</tbody></table></div><p class="hint">${esc(PROMO_PAID_HINT)}</p>`
      : '<p class="detail-empty">Bu promokod hali ishlatilmagan.</p>';
  } catch (error) {
    document.getElementById('promoUsageList').innerHTML = `<p class="detail-empty">${esc(error.message || 'Yuklanmadi')}</p>`;
  }
}

// --- Inventar birligi batafsil: akkaunt kimga va qachon ketgan ---
async function openInvDetail(id) {
  const modal = document.getElementById('invDetailModal');
  const body = document.getElementById('invDetailBody');
  body.innerHTML = '<p class="detail-empty">Yuklanmoqda…</p>';
  modal.hidden = false;

  try {
    const { detail: d } = await api('admin-inventory', {
      method: 'POST',
      body: JSON.stringify({ action: 'detail', id }),
    });
    document.getElementById('invDetailTitle').textContent = `${d.type === 'license_key' ? 'Kalit' : 'Akkaunt'} — ${d.status}`;

    const who = d.user
      ? [
        cellHtml('Kimga ketgan', userLinkHtml(d.user.telegram_id, userLabel(d.user))),
        cell('Telegram ID', d.user.telegram_id),
        cell('Ism', d.user.full_name || '—'),
      ].join('')
      : '';

    const order = d.order
      ? [
        cell('Buyurtma №', d.order.order_number),
        cell('Buyurtma holati', PURCHASE_STATUS[d.order.status] || d.order.status),
        cell('To\'langan', `${money(d.order.amount)} UZS`),
        cell('Promokod', d.order.promo_code || '—'),
      ].join('')
      : '';

    body.innerHTML = `
      <div class="detail-grid">
        ${cell('Reja', d.plan_name || '—')}
        ${cell('Turi', d.type)}
        ${cell('Holat', d.status)}
        ${cell('Login', d.login_masked || '—')}
      </div>
      <h4>Kimga ketgan</h4>
      ${d.user ? `<div class="detail-grid">${who}</div>` : '<p class="detail-empty">Hali hech kimga biriktirilmagan.</p>'}
      <h4>Buyurtma</h4>
      ${d.order ? `<div class="detail-grid">${order}</div>` : '<p class="detail-empty">Bog\'langan buyurtma yo\'q.</p>'}
      <h4>Vaqt chizig'i</h4>
      <div class="detail-grid">
        ${cell('Qo\'shilgan', dt(d.created_at))}
        ${cell('Band qilingan', dt(d.reserved_at))}
        ${cell('Yetkazilgan', dt(d.delivered_at))}
        ${cell('Sotilgan', dt(d.sold_at))}
      </div>
      ${d.notes ? `<h4>Izoh</h4><p>${esc(d.notes)}</p>` : ''}`;
  } catch (error) {
    body.innerHTML = `<p class="detail-empty">${esc(error.message || 'Yuklanmadi')}</p>`;
  }
}

// Qo'lda yetkazish formasi qachon ko'rinadi: to'lov qabul qilingan, lekin
// hali yetkazilmagan (qo'lda ulanadigan reja, zaxira yo'q, yetkazish xato).
function canDeliverManually(d) {
  if (!d || d.order_type === 'topup') return false;
  if (['rejected', 'cancelled', 'expired', 'waiting_payment', 'pending_payment', 'payment_uploaded', 'checking'].includes(d.status)) return false;
  return d.delivery.status !== 'delivered' && d.status !== 'completed';
}

// --- Buyurtma batafsil: pul taqsimoti, yetkazilgan akkaunt, vaqt chizig'i ---
async function openOrderDetail(id) {
  const modal = document.getElementById('orderDetailModal');
  const body = document.getElementById('orderDetailBody');
  body.innerHTML = '<p class="detail-empty">Yuklanmoqda…</p>';
  modal.hidden = false;

  try {
    const { detail: d } = await api(`admin-orders?order_id=${encodeURIComponent(id)}`);
    document.getElementById('orderDetailTitle').textContent = `Buyurtma ${d.order_number}`;

    const items = d.delivery.items || [];
    const delivered = items.length
      ? `<div class="table-card"><table><thead><tr><th>Turi</th><th>Login</th><th>Holat</th><th>Yetkazilgan</th><th>Sotilgan</th></tr></thead><tbody>${items.map((i) => `
        <tr>
          <td>${esc(i.type)}</td>
          <td>${esc(i.login_masked || '—')}</td>
          <td>${esc(i.status)}</td>
          <td>${dt(i.delivered_at)}</td>
          <td>${dt(i.sold_at)}</td>
        </tr>`).join('')}</tbody></table></div>
        <p class="hint">Login/parolni to'liq ko'rish uchun Inventory bo'limidagi "Ko'rish" tugmasidan foydalaning.</p>`
      : '<p class="detail-empty">Bu buyurtmaga akkaunt biriktirilmagan.</p>';

    body.innerHTML = `
      <div class="detail-grid">
        ${cellHtml('Mijoz', userLinkHtml(d.user.telegram_id, userLabel(d.user)))}
        ${cellHtml('Telegram ID', userLinkHtml(d.user.telegram_id))}
        ${cell('Obuna', d.plan_name)}
        ${cell('Holat', PURCHASE_STATUS[d.status] || d.status)}
      </div>
      <h4>To'lov</h4>
      <div class="detail-grid">
        ${cell('To\'langan summa', `${money(d.money.amount)} UZS`)}
        ${cell('Promokod', d.money.promo_code || '—')}
        ${cell('Chegirma', `${money(d.money.discount_amount)} UZS`)}
        ${cell('Balansdan', `${money(d.money.balance_used)} UZS`)}
        ${cell('Cashback', `${money(d.money.cashback_amount)} UZS`)}
        ${cell('To\'lov usuli', d.money.payment_method || '—')}
      </div>
      <h4>Yetkazilgan akkaunt</h4>
      ${delivered}
      ${d.delivery.error ? `<p class="detail-empty">Yetkazishda xato: ${esc(d.delivery.error)} (${esc(d.delivery.attempts)} urinish)</p>` : ''}
      ${canDeliverManually(d) ? `
      <h4>📦 Qo'lda yetkazish</h4>
      <p class="hint">${d.delivery.status === 'manual_required'
        ? 'Bu reja qo\'lda ulanadi. Login/parol, kalit yoki yo\'riqnomani yozing — mijozga bot orqali ketadi, buyurtma yakunlanadi.'
        : 'Avtomatik yetkazish o\'tmagan bo\'lsa, ma\'lumotni o\'zingiz yuborishingiz mumkin — mijozga bot orqali ketadi, buyurtma yakunlanadi.'}</p>
      <textarea id="manualDeliverText" rows="4" style="width:100%" placeholder="Login: ...&#10;Parol: ...&#10;Yo'riqnoma: ..."></textarea>
      <div class="actions"><button type="button" id="manualDeliverBtn" data-id="${esc(d.id)}">Mijozga yuborish va yakunlash</button></div>` : ''}
      <h4>Vaqt chizig'i</h4>
      <div class="detail-grid">
        ${cell('Yaratilgan', dt(d.timeline.created_at))}
        ${cell('Chek yuklangan', dt(d.timeline.receipt_uploaded_at))}
        ${cell('To\'langan', dt(d.timeline.paid_at))}
        ${cell('Tasdiqlangan', dt(d.timeline.approved_at))}
        ${cell('Yetkazilgan', dt(d.timeline.delivered_at))}
        ${cell('Yakunlangan', dt(d.timeline.completed_at))}
      </div>
      ${d.admin_comment ? `<h4>Admin izohi</h4><p>${esc(d.admin_comment)}</p>` : ''}`;
  } catch (error) {
    body.innerHTML = `<p class="detail-empty">${esc(error.message || 'Yuklanmadi')}</p>`;
  }
}

// --- Messages ---
const BC_STATUS = {
  awaiting_message: '📣 Xabar kutilyapti (botda)',
  awaiting_confirm: '👀 Tasdiq kutilyapti (botda)',
  scheduled: '⏰ Rejalashtirilgan',
  queued: '⏳ Navbatda',
  sending: '📤 Yuborilmoqda',
  done: '✅ Yakunlandi',
  cancelled: '❌ Bekor qilingan',
  failed: '⚠️ Xato',
};
const BC_ACTIVE = new Set(['awaiting_message', 'awaiting_confirm', 'queued', 'sending']);
// To'xtatish/bekor qilish mumkin bo'lganlar (rejalashtirilgan ham). Tarix faqat
// BC_ACTIVE uchun 5 soniyada yangilanadi — soatlab kutadigan ish uchun emas.
const BC_CANCELLABLE = new Set([...BC_ACTIVE, 'scheduled']);

// datetime-local qiymati Toshkent vaqti deb olinadi (UTC+5, yozgi vaqt yo'q) —
// admin brauzeri qaysi mintaqada bo'lishidan qat'i nazar.
function tashkentLocalToIso(value) {
  return value ? new Date(`${value}:00+05:00`).toISOString() : null;
}

function syncScheduleFields() {
  const type = document.getElementById('messageType')?.value || 'individual';
  const on = Boolean(document.getElementById('messageScheduleOn')?.checked);
  document.getElementById('messageScheduleLabel').hidden = type === 'individual';
  document.getElementById('messageScheduleAtLabel').hidden = type === 'individual' || !on;
  const at = document.getElementById('messageScheduleAt');
  if (on && at && !at.value) {
    // Sukut: ertaga 10:00 (Toshkent)
    const tomorrow = new Date(Date.now() + 5 * 3600 * 1000 + 24 * 3600 * 1000).toISOString().slice(0, 10);
    at.value = `${tomorrow}T10:00`;
  }
}
document.getElementById('messageScheduleOn')?.addEventListener('change', syncScheduleFields);

// Tur o'zgarganda kerakli maydonlar ko'rinadi: ID (individual), segment
// (broadcast/admin), matn (individual/broadcast).
function syncMessageForm() {
  const type = document.getElementById('messageType')?.value || 'individual';
  const set = (id, hidden) => { const el = document.getElementById(id); if (el) el.hidden = hidden; };
  set('messageTelegramIdLabel', type !== 'individual');
  set('messageSegmentLabel', type === 'individual');
  set('messageTextLabel', type === 'admin');
  set('messageAdminHint', type !== 'admin');
  const text = document.getElementById('messageText');
  if (text) text.required = type !== 'admin';
  const btn = document.getElementById('messageSubmit');
  if (btn) btn.textContent = type === 'admin' ? '📣 Botda xabar kutilsin' : 'Yuborish';
  syncScheduleFields();
}
document.getElementById('messageType')?.addEventListener('change', syncMessageForm);

function renderBroadcasts(jobs = []) {
  const root = document.getElementById('broadcastList');
  if (!root) return;
  if (!jobs.length) {
    root.innerHTML = '<p class="detail-empty">Hali broadcast yuborilmagan.</p>';
    return;
  }
  const segName = (s) => (state.broadcastSegments && state.broadcastSegments[s]) || s;
  root.innerHTML = `<table><thead><tr><th>Vaqt</th><th>Tur</th><th>Kimga</th><th>Holat</th><th>Yuborildi</th><th>Xato</th><th>Matn</th><th></th></tr></thead><tbody>${jobs.map((j) => `
    <tr>
      <td>${dt(j.created_at)}</td>
      <td>${j.kind === 'copy' ? '📣 Admin xabari' : 'Matn'}</td>
      <td>${esc(segName(j.segment))} (${esc(j.total)})</td>
      <td><span class="badge">${esc(BC_STATUS[j.status] || j.status)}</span>${j.status === 'sending' ? ` <span class="hint">${esc(j.cursor)}/${esc(j.total)}</span>` : ''}${j.scheduled_at && ['awaiting_message', 'awaiting_confirm', 'scheduled'].includes(j.status) ? `<div class="hint">⏰ ${dt(j.scheduled_at)}</div>` : ''}</td>
      <td>${esc(j.sent)}</td>
      <td>${esc(j.failed)}</td>
      <td>${j.text ? esc(String(j.text).slice(0, 60)) + (j.text.length > 60 ? '…' : '') : '—'}${j.error ? `<div class="hint">${esc(j.error)}</div>` : ''}</td>
      <td>${BC_CANCELLABLE.has(j.status) ? `<button class="ghost danger bc-cancel" data-id="${esc(j.id)}">${j.status === 'scheduled' ? 'Bekor qilish' : 'To\'xtatish'}</button>` : ''}</td>
    </tr>`).join('')}</tbody></table>`;
}

let broadcastPollTimer = null;
async function loadBroadcasts() {
  clearTimeout(broadcastPollTimer);
  try {
    const data = await api('admin-messages');
    if (data.segments && !state.broadcastSegments) {
      state.broadcastSegments = data.segments;
      const select = document.getElementById('messageSegment');
      if (select) select.innerHTML = Object.entries(data.segments).map(([k, v]) => `<option value="${esc(k)}">${esc(v)}</option>`).join('');
    }
    const jobs = data.jobs || [];
    renderBroadcasts(jobs);
    // Faol ish bo'lsa jarayonni 5 soniyada bir yangilab turamiz.
    if (jobs.some((j) => BC_ACTIVE.has(j.status))) {
      broadcastPollTimer = setTimeout(() => loadBroadcasts().catch(() => {}), 5000);
    }
  } catch (error) {
    const root = document.getElementById('broadcastList');
    if (root) root.innerHTML = `<p class="detail-empty">${esc(error.message || 'Yuklanmadi')}</p>`;
  }
}
document.getElementById('broadcastRefresh')?.addEventListener('click', () => loadBroadcasts());
document.getElementById('broadcastList')?.addEventListener('click', async (event) => {
  const btn = event.target.closest('.bc-cancel');
  if (!btn) return;
  if (!confirm('Broadcast to\'xtatilsinmi? Ketib ulgurgan xabarlar qaytmaydi.')) return;
  btn.disabled = true;
  try {
    await api('admin-messages', { method: 'POST', body: JSON.stringify({ type: 'cancel', job_id: btn.dataset.id }) });
  } catch (error) {
    alert(error.message);
  }
  await loadBroadcasts();
});

document.getElementById('messageForm')?.addEventListener('submit', async (event) => {
  event.preventDefault();
  const type = document.getElementById('messageType').value;
  const text = document.getElementById('messageText').value;
  const telegramId = document.getElementById('messageTelegramId').value;
  const segment = document.getElementById('messageSegment')?.value || 'all';
  if (type === 'individual' && !telegramId) { alert('Telegram ID kiriting'); return; }
  if (type !== 'admin' && !text.trim()) { alert('Xabar matnini yozing'); return; }
  const scheduleOn = type !== 'individual' && Boolean(document.getElementById('messageScheduleOn')?.checked);
  const scheduledAt = scheduleOn ? tashkentLocalToIso(document.getElementById('messageScheduleAt')?.value) : null;
  if (scheduleOn && !scheduledAt) { alert('Yuborish vaqtini tanlang'); return; }
  if (type === 'broadcast' && !confirm(scheduledAt
    ? `Matn ${document.getElementById('messageScheduleAt').value.replace('T', ' ')} (Toshkent) da tanlangan segmentga yuborilsinmi?`
    : 'Matn tanlangan segmentga yuborilsinmi?')) return;
  const result = document.getElementById('messageResult');
  const btn = document.getElementById('messageSubmit');
  result.style.color = '';
  result.textContent = type === 'admin' ? 'Botga so\'rov yuborilmoqda...' : 'Yuborilmoqda...';
  btn.disabled = true;
  try {
    const res = await api('admin-messages', { method: 'POST', body: JSON.stringify({ type, text, telegram_id: telegramId, segment, scheduled_at: scheduledAt }) });
    result.textContent = res.message || 'Yuborildi!';
    if (type !== 'admin') document.getElementById('messageText').value = '';
    await loadBroadcasts();
  } catch (err) {
    result.textContent = err.message;
    result.style.color = 'var(--danger)';
  } finally {
    btn.disabled = false;
  }
});

// --- Orders ---
document.getElementById('reloadOrdersButton')?.addEventListener('click', () => loadOrders().catch((e) => alert(e.message)));
document.getElementById('orderStatusFilter')?.addEventListener('change', () => loadOrders().catch((e) => alert(e.message)));
document.getElementById('ordersLoadMore')?.addEventListener('click', () => loadOrders({ append: true }).catch((e) => alert(e.message)));

// Qidiruv har bosilgan harfda so'rov yubormasin — 350ms kutadi.
let orderSearchTimer = null;
document.getElementById('orderSearch')?.addEventListener('input', () => {
  clearTimeout(orderSearchTimer);
  orderSearchTimer = setTimeout(() => loadOrders().catch((e) => alert(e.message)), 350);
});
['orderType', 'orderFrom', 'orderTo'].forEach((id) => {
  document.getElementById(id)?.addEventListener('change', () => loadOrders().catch((e) => alert(e.message)));
});
// CSV: faqat yuklangan sahifa emas — joriy filtr bo'yicha BARCHA buyurtmalar
// (sahifalab yig'iladi).
document.getElementById('exportOrdersCsv')?.addEventListener('click', async (event) => {
  const btn = event.currentTarget;
  btn.disabled = true;
  try {
    const all = [];
    let total = Infinity;
    while (all.length < total && all.length < 20000) {
      const params = orderFilterParams();
      params.set('limit', '500');
      params.set('offset', String(all.length));
      const data = await api(`admin-orders?${params.toString()}`);
      const batch = data.orders || [];
      total = Number(data.total ?? batch.length);
      all.push(...batch);
      if (!batch.length) break;
    }
    const header = ['№', 'User', 'Tur', 'Reja', 'Summa', 'Promo', 'Chegirma', 'Balansdan', 'Cashback', 'Status', 'Delivery', 'Vaqt'];
    const rows = [header, ...all.map((o) => [
      o.order_number, o.user_telegram_id, o.order_type || 'purchase', o.plan_name || '-',
      o.unique_price ?? o.amount, o.promo_code || '', o.discount_amount || 0,
      o.balance_used || 0, o.cashback_amount || 0,
      o.status, o.delivery_status || '-',
      new Date(o.created_at).toLocaleString('uz-UZ'),
    ])];
    exportCsv('orders.csv', rows);
  } catch (error) {
    alert(error.message || 'Eksport xatosi');
  } finally {
    btn.disabled = false;
  }
});
// Dashboard'dagi muammoli buyurtmalar: "Inventar" tugmasi rejani tanlab
// Inventory bo'limiga o'tadi; qolgan tugmalar buyurtmalar ro'yxati bilan bir xil.
document.getElementById('attentionRefresh')?.addEventListener('click', () => loadAttention());
// Eski (30 kundan oldingi) muammoli buyurtmalarni bittada xabarsiz yopish
document.getElementById('attentionCloseStale')?.addEventListener('click', async (event) => {
  const btn = event.currentTarget;
  if (!confirm('30 kundan eski barcha muammoli buyurtmalar "yakunlangan" deb belgilanadi. Mijozlarga hech qanday xabar ketmaydi, akkaunt berilmaydi. Davom etilsinmi?')) return;
  btn.disabled = true;
  try {
    const res = await api('admin-orders', { method: 'POST', body: JSON.stringify({ action: 'close_stale', days: 30 }) });
    alert(`Yopildi: ${res.closed} / ${res.total}${res.errors?.length ? `\n${res.errors.slice(0, 5).join('\n')}` : ''}`);
  } catch (error) {
    alert(error.message || 'Xatolik');
  } finally {
    btn.disabled = false;
  }
  await Promise.all([loadAttention(), loadOrders().catch(() => {})]);
});
document.getElementById('attentionList')?.addEventListener('click', (event) => {
  const stockBtn = event.target.closest('.attention-stock');
  if (!stockBtn) return;
  const select = document.getElementById('inventoryPlanId');
  if (select && stockBtn.dataset.plan) select.value = stockBtn.dataset.plan;
  switchView('inventory');
  loadInventory().catch(() => {});
});
// Buyurtma tafsilotidagi "Qo'lda yetkazish" formasi
document.getElementById('orderDetailBody')?.addEventListener('click', async (event) => {
  const btn = event.target.closest('#manualDeliverBtn');
  if (!btn) return;
  const text = document.getElementById('manualDeliverText')?.value.trim() || '';
  if (!text) { alert('Mijozga yuboriladigan matnni yozing (login/parol, kalit yoki yo\'riqnoma).'); return; }
  if (!confirm('Matn mijozga bot orqali yuboriladi va buyurtma "yetkazildi" deb yakunlanadi. Davom etilsinmi?')) return;
  btn.disabled = true;
  try {
    await api('admin-orders', { method: 'POST', body: JSON.stringify({ action: 'deliver_manual', orderId: btn.dataset.id, text }) });
    alert('Yuborildi va buyurtma yakunlandi.');
    await openOrderDetail(btn.dataset.id);
    await Promise.all([loadOrders(), loadDashboard()]);
  } catch (error) {
    alert(error.message || 'Xatolik');
    btn.disabled = false;
  }
});
function handleOrderListClick(event) {
  const detailBtn = event.target.closest('.order-detail');
  if (detailBtn) {
    openOrderDetail(detailBtn.dataset.id).catch((e) => alert(e.message));
    return;
  }
  const btn = event.target.closest('.order-action');
  if (!btn) return;
  runOrderAction(btn).catch((e) => alert(e.message));
}
document.getElementById('attentionList')?.addEventListener('click', handleOrderListClick);
document.getElementById('ordersList')?.addEventListener('click', handleOrderListClick);
async function runOrderAction(btn) {
  if (btn.dataset.action === 'mark_paid'
    && !confirm('To\'lov haqiqatan keldimi? Buyurtma to\'langan deb belgilanadi va mijozga yetkaziladi.')) return;
  if (btn.dataset.action === 'close_silent'
    && !confirm('Buyurtma "yakunlangan" deb belgilanadi. Mijozga xabar ketmaydi, akkaunt berilmaydi. Tashqarida hal qilingan bo\'lsa bosing.')) return;
  btn.disabled = true;
  try {
    const res = await api('admin-orders', { method: 'POST', body: JSON.stringify({ action: btn.dataset.action, orderId: btn.dataset.id }) });
    if (btn.dataset.action === 'mark_paid') {
      const d = res?.delivery;
      alert(res?.topup
        ? 'To\'lov qabul qilindi, balans to\'ldirildi.'
        : d?.code === 'MANUAL_REQUIRED'
          ? 'To\'lov qabul qilindi. Bu reja qo\'lda ulanadi — "Batafsil" → Yetkazish.'
          : d?.ok ? 'To\'lov qabul qilindi va yetkazildi.' : `To‘lov qabul qilindi, lekin yetkazishda muammo: ${d?.message || 'noma’lum'}`);
    } else if (res?.delivery?.admin_message) alert(`Delivery: ${res.delivery.admin_message}`);
    else if (res?.delivery?.message) alert(`Delivery: ${res.delivery.message}`);
    if (!res?.ok && res?.error) alert(res.error);
  } catch (error) {
    alert(error.message || 'Xatolik');
  } finally {
    btn.disabled = false;
  }
  await loadOrders();
  await loadDashboard();
}

// --- Inventory ---
document.getElementById('inventoryFilterForm')?.addEventListener('submit', async (event) => {
  event.preventDefault();
  await loadInventory().catch((e) => alert(e.message));
});
// Holat filtri allaqachon yuklangan ro'yxat ustida ishlaydi — qayta so'rov shart emas.
document.getElementById('inventoryStatusFilter')?.addEventListener('change', () => renderInventory());
onSubmit('inventoryForm', async () => {
  await api('admin-inventory', {
    method: 'POST',
    body: JSON.stringify({
      plan_id: document.getElementById('inventoryPlanIdCreate').value,
      type: document.getElementById('inventoryType').value,
      login: document.getElementById('inventoryLogin').value || null,
      password: document.getElementById('inventoryPassword').value || null,
      license_key: document.getElementById('inventoryLicenseKey').value || null,
      notes: document.getElementById('inventoryNotes').value || null,
    }),
  });
  document.getElementById('inventoryPassword').value = '';
  document.getElementById('inventoryLicenseKey').value = '';
  await loadInventory();
});
document.getElementById('inventoryList')?.addEventListener('click', async (event) => {
  const detailBtn = event.target.closest('.inv-detail');
  if (detailBtn) {
    openInvDetail(detailBtn.dataset.id).catch((e) => alert(e.message));
    return;
  }
  // "Ko'rish" — maskalangan login/parol/kalit o'rniga haqiqiy qiymatlarni ochadi.
  // Qayta bosilsa ("Yashirish") ro'yxatdagi maskalangan holatga qaytaradi.
  const reveal = event.target.closest('.inv-reveal');
  if (reveal) {
    const row = reveal.closest('tr');
    const masked = state.inventory.find((i) => String(i.id) === String(reveal.dataset.id));
    if (reveal.dataset.open === '1') {
      row.querySelector('.inv-login').textContent = masked?.login || '-';
      row.querySelector('.inv-pass').textContent = masked?.password_encrypted || '-';
      row.querySelector('.inv-key').textContent = masked?.license_key_encrypted || '-';
      reveal.dataset.open = '';
      reveal.textContent = "Ko'rish";
      return;
    }
    reveal.disabled = true;
    try {
      const data = await api('admin-inventory', { method: 'POST', body: JSON.stringify({ action: 'reveal', id: reveal.dataset.id }) });
      const item = data.item || {};
      // textContent — kredensiallardagi maxsus belgilar HTML sifatida talqin qilinmasin
      row.querySelector('.inv-login').textContent = item.login || '-';
      row.querySelector('.inv-pass').textContent = item.password || '-';
      row.querySelector('.inv-key').textContent = item.license_key || '-';
      if (item.extra_data || item.notes) {
        row.title = [item.extra_data, item.notes].filter(Boolean).join('\n');
      }
      reveal.dataset.open = '1';
      reveal.textContent = 'Yashirish';
    } catch (error) {
      alert(error.message || "Ko'rsatib bo'lmadi");
    } finally {
      reveal.disabled = false;
    }
    return;
  }

  const btn = event.target.closest('.inv-disable');
  if (!btn) return;
  await api('admin-inventory', { method: 'POST', body: JSON.stringify({ action: 'disable', id: btn.dataset.id }) });
  await loadInventory();
});

// --- Inventar: ko'p qatorli import ---
document.getElementById('bulkLines')?.addEventListener('input', (e) => {
  const n = e.target.value.split(/\r?\n/).filter((l) => l.trim()).length;
  const el = document.getElementById('bulkCount');
  if (el) el.textContent = n ? `${n} ta qator` : '';
});
onSubmit('bulkForm', async () => {
  const lines = document.getElementById('bulkLines').value;
  const n = lines.split(/\r?\n/).filter((l) => l.trim()).length;
  if (!n) { alert('Qatorlarni kiriting'); return; }
  const result = document.getElementById('bulkResult');
  result.style.color = '';
  result.textContent = 'Import qilinmoqda…';
  const res = await api('admin-inventory', {
    method: 'POST',
    body: JSON.stringify({
      action: 'bulk',
      plan_id: document.getElementById('bulkPlanId').value,
      type: document.getElementById('bulkType').value,
      lines,
      notes: document.getElementById('bulkNotes').value || null,
    }),
  });
  result.textContent = `Qo'shildi: ${res.inserted}${res.skipped ? `, o'tkazib yuborildi: ${res.skipped}` : ''}`
    + (res.errors?.length ? ` — ${res.errors.slice(0, 3).join('; ')}` : '');
  document.getElementById('bulkLines').value = '';
  document.getElementById('bulkCount').textContent = '';
  const sel = document.getElementById('inventoryPlanId');
  if (sel) sel.value = document.getElementById('bulkPlanId').value;
  await loadInventory();
});

// --- Obunalar ---
function subStatusBadge(s) {
  if (s.status === 'cancelled') return '<span class="badge">Bekor qilingan</span>';
  if (s.is_expired) return '<span class="badge">Tugagan</span>';
  if (s.days_left !== null && s.days_left <= 3) return `<span class="badge" style="background:var(--danger-tint);color:var(--danger)">${esc(s.days_left)} kun qoldi</span>`;
  if (s.days_left !== null && s.days_left <= 7) return `<span class="badge" style="background:#FEF3C7;color:#B45309">${esc(s.days_left)} kun qoldi</span>`;
  return `<span class="badge" style="background:var(--success-tint);color:var(--success)">Faol${s.days_left !== null ? ` · ${esc(s.days_left)} kun` : ''}</span>`;
}

function renderSubscriptions(items = [], summary = {}) {
  const stats = document.getElementById('subStats');
  if (stats) {
    stats.innerHTML = [
      ['Faol obunalar', summary.active ?? 0],
      ['7 kun ichida tugaydi', summary.expiring_7d ?? 0],
      ['Tugagan / bekor', summary.expired ?? 0],
    ].map(([l, v]) => `<div class="card"><h3>${esc(l)}</h3><strong>${esc(v)}</strong></div>`).join('');
  }
  const root = document.getElementById('subList');
  if (!root) return;
  if (!items.length) {
    root.innerHTML = '<p class="detail-empty">Bu filtr bo\'yicha obuna yo\'q.</p>';
    return;
  }
  root.innerHTML = `<table><thead><tr><th>Mijoz</th><th>Obuna</th><th>Boshlangan</th><th>Tugaydi</th><th>Holat</th><th>Eslatma</th><th>Amal</th></tr></thead><tbody>${items.map((s) => `
    <tr>
      <td>${userLinkHtml(s.user_telegram_id, userLabel(s.user))}${s.user?.phone ? `<div class="hint">${esc(s.user.phone)}</div>` : ''}</td>
      <td>${esc(s.plan_name || '-')}</td>
      <td>${dt(s.started_at || s.created_at)}</td>
      <td>${dt(s.expires_at)}</td>
      <td>${subStatusBadge(s)}</td>
      <td class="hint">${s.reminder_3d_sent ? '3k ✓ ' : ''}${s.reminder_1d_sent ? '1k ✓ ' : ''}${s.expired_notified ? 'tugadi ✓' : ''}</td>
      <td>
        <button class="ghost sub-extend owner-only" data-id="${esc(s.id)}" data-days="30">+30 kun</button>
        <button class="ghost sub-extend owner-only" data-id="${esc(s.id)}" data-days="">+N kun</button>
        <button class="ghost sub-remind owner-only" data-id="${esc(s.id)}">Eslatma</button>
        ${s.status === 'active' ? `<button class="ghost danger sub-cancel owner-only" data-id="${esc(s.id)}">Bekor</button>` : ''}
      </td>
    </tr>`).join('')}</tbody></table>`;
}

async function loadSubscriptions() {
  const filter = document.getElementById('subFilter')?.value || 'active';
  try {
    const data = await api(`admin-subscriptions?filter=${encodeURIComponent(filter)}`);
    renderSubscriptions(data.items || [], data.summary || {});
  } catch (error) {
    const root = document.getElementById('subList');
    if (root) root.innerHTML = `<p class="detail-empty">${esc(error.message || 'Yuklanmadi')}</p>`;
  }
}
document.getElementById('subFilter')?.addEventListener('change', () => loadSubscriptions());
document.getElementById('subRefresh')?.addEventListener('click', () => loadSubscriptions());
document.getElementById('subList')?.addEventListener('click', async (event) => {
  const extendBtn = event.target.closest('.sub-extend');
  const remindBtn = event.target.closest('.sub-remind');
  const cancelBtn = event.target.closest('.sub-cancel');
  try {
    if (extendBtn) {
      let days = Number(extendBtn.dataset.days || 0);
      if (!days) {
        const raw = prompt('Necha kunga uzaytirilsin?', '30');
        if (raw === null) return;
        days = Number(raw);
      }
      if (!(days > 0)) { alert('Kunlar soni noto\'g\'ri'); return; }
      const res = await api('admin-subscriptions', { method: 'POST', body: JSON.stringify({ action: 'extend', id: extendBtn.dataset.id, days }) });
      alert(`Uzaytirildi (+${days} kun)${res.notified ? ', mijozga xabar ketdi' : ''}.`);
    } else if (remindBtn) {
      await api('admin-subscriptions', { method: 'POST', body: JSON.stringify({ action: 'remind', id: remindBtn.dataset.id }) });
      alert('Eslatma yuborildi.');
    } else if (cancelBtn) {
      if (!confirm('Obuna bekor qilinsinmi? Eslatmalar to\'xtaydi.')) return;
      await api('admin-subscriptions', { method: 'POST', body: JSON.stringify({ action: 'cancel', id: cancelBtn.dataset.id }) });
    } else {
      return;
    }
    await loadSubscriptions();
  } catch (error) {
    alert(error.message);
  }
});

// --- Image upload setup ---
setupImageUpload('planImageFile', 'planImageUrl', 'planImagePreview', 'planImageUploadBtn');
setupImageUpload('bannerImageFile', 'bannerImageUrl', 'bannerImagePreview', 'bannerImageUploadBtn');

// --- Responsive jadvallar: mobil (<768px) da qatorlar kartochkaga aylanadi ---
// Har bir <td> ga ustun sarlavhasini data-label qilib yozamiz (CSS ::before ishlatadi).
// app.js render funksiyalarini o'zgartirmasdan, har qanday qayta chizishdan keyin ishlaydi.
function labelizeTables() {
  document.querySelectorAll('.table-card table').forEach((table) => {
    const heads = [...table.querySelectorAll('thead th')].map((th) => th.textContent.trim());
    if (!heads.length) return;
    table.querySelectorAll('tbody tr').forEach((tr) => {
      [...tr.children].forEach((td, i) => {
        if (heads[i]) td.setAttribute('data-label', heads[i]);
      });
    });
  });
}
const contentEl = document.querySelector('.content');
if (contentEl) {
  new MutationObserver(() => window.requestAnimationFrame(labelizeTables)).observe(contentEl, { childList: true, subtree: true });
}

// --- Mobil sidebar (hamburger menu) ---
const sidebarEl = document.getElementById('sidebar');
const backdropEl = document.getElementById('sidebarBackdrop');
function closeSidebar() { sidebarEl?.classList.remove('open'); backdropEl?.classList.remove('show'); }
function openSidebar() { sidebarEl?.classList.add('open'); backdropEl?.classList.add('show'); }
document.getElementById('menuToggle')?.addEventListener('click', () => {
  if (sidebarEl?.classList.contains('open')) closeSidebar(); else openSidebar();
});
backdropEl?.addEventListener('click', closeSidebar);

// --- Yordam (Help) bo'limi: akkordeon ---
const HELP_ITEMS = [
  { icon: '📊', title: 'Dashboard', body: 'Umumiy statistika: foydalanuvchilar soni, buyurtmalar, tushum grafigi. Egasi uchun “Tannarx” va “Sof foyda (marja)” kartalari, grafikdagi yashil foyda ustunlari va “Rejalar bo’yicha foyda” jadvali ham ko’rinadi (operator ko’rmaydi). Foyda = sotuv (chegirmadan keyin) − tannarx; tannarx “Rejalar” bo’limida kiritiladi. Bu yerda hech narsa o’zgartirish mumkin emas, faqat ko’rish uchun.' },
  { icon: '🗂️', title: 'Kategoriyalar', body: 'Mahsulotlar guruhlari. Masalan "Video tahrirlash", "AI asboblar". Kategoriya qo’shsangiz katalogda filtr sifatida chiqadi. Tartib raqami kichik bo’lgani birinchi ko’rinadi.' },
  { icon: '📦', title: 'Rejalar (Mahsulotlar)', body: 'Sotiladigan obunalar. Har bir rejada: nomi, tavsifi, narxi, chegirma narxi, kategoriyasi, muddat (kunlarda), stok soni. Stok 0 bo’lsa "Tugagan" ko’rinadi. Rasm yuklash mumkin. “Tannarx (1 dona)” — reja sizga necha pulga tushishi; sof foyda shu bilan hisoblanadi, mijozlarga ko’rinmaydi.' },
  { icon: '🔑', title: 'Inventory', body: 'Avtomatik yetkaziladigan rejalar uchun akkaunt/kalitlar zaxirasi. Har bir sotuvda bittasi avtomatik foydalanuvchiga yuboriladi. Zaxira kamayganda ogohlantirish keladi.' },
  { icon: '🖼️', title: 'Bannerlar', body: 'Katalog tepasida aylanadigan reklama bannerlari. Sarlavha, matn, tugma, havola va gradient yoki rasm qo’shish mumkin. Havola sifatida ichki action (topup, catalog) yoki tashqi URL yozish mumkin.' },
  { icon: '❓', title: 'FAQ', body: 'Profil sahifasida ko’rinadigan savol-javoblar. Savol va javob yozing, tartibini (↑/↓) belgilang.' },
  { icon: '🎟️', title: 'Promokodlar', body: 'Chegirma kodlari. Kod, chegirma turi (foiz/summa), qiymati, minimal buyurtma summasi, amal muddati. Foydalanuvchi checkout’da kiritadi.' },
  { icon: '⭐', title: 'Sharhlar', body: 'Foydalanuvchilar yozgan sharhlar. Tasdiqlash, rad etish yoki o’chirish mumkin. Faqat tasdiqlangan sharhlar mahsulotda ko’rinadi.' },
  { icon: '👥', title: 'Foydalanuvchilar', body: 'Ro’yxatdan o’tgan barcha foydalanuvchilar. Qidiruv, bloklash/blokdan chiqarish mumkin. Bloklangan foydalanuvchi botni ham, Mini App’ni ham ishlata olmaydi. “Sarflagan” — mijozning pul tushgan xaridlari summasi (chegirmadan keyin). “Ko’p sarflaganlar” saralashi eng sodiq mijozlarni tepaga chiqaradi. “💸 Guruhga pul qo’shish” — hammaga, ommaviy xabar segmentiga (xarid qilganlar, balansi borlar, 30 kun faol bo’lmaganlar, til…) yoki teg bo’yicha (masalan “vip”) pul qo’shadi; oldin nechta odamga va jami qancha ketishi ko’rsatiladi. Tugma ikki marta bosilsa ham pul bir marta qo’shiladi.' },
  { icon: '🛒', title: 'Buyurtmalar', body: 'Barcha xaridlar. Statuslar: kutilmoqda, tasdiqlangan, rad etilgan, tugallangan. Admin approve/reject qiladi. "Batafsil" tugmasi qaysi akkaunt kimga va qachon ketganini, promokod va chegirmani ko’rsatadi. Qidiruv buyurtma raqami yoki Telegram ID bo’yicha. CSV export mumkin.' },
  { icon: '📥', title: 'Leadlar', body: 'Saytdagi "Izlagan obunangiz yo’qmi?" formasidan kelgan so’rovlar. Har biri adminga Telegram xabari sifatida ham keladi. Bajarilganini belgilash yoki o’chirish mumkin.' },
  { icon: '💬', title: 'Murojaatlar', body: 'Mijozlar botda «💬 Admin bilan yozishish» tugmasi (bosh menyu, to’lov ekrani, Mini App → Profil) orqali yozgan xabarlar. Oxirgi buyurtma raqami avtomatik biriktiriladi; har xabar nusxasi Telegram’da adminlarga ham boradi. “Ochish” — suhbat; pastda javob yozasiz, u mijozga bot orqali ketadi. Menyudagi raqam — o’qilmagan murojaatlar.' },
  { icon: '✉️', title: 'Xabar yuborish', body: 'Bitta foydalanuvchiga, matnli broadcast (segment bo’yicha) yoki «Admin xabari»: tugmani bossangiz bot sizga Telegram’da «xabar kutilyapti» deb yozadi, unga rasm/video/fayl/matn yuborasiz, bot ko’rsatib tasdiq so’raydi, tasdiqlagach hammaga ketadi. Yuborish fon rejimida, jarayon tarixda ko’rinadi, istalgan payt to’xtatish mumkin. “⏰ Keyinroq yuborish” belgisi bilan matnli broadcast yoki Admin xabarini kerakli vaqtga (Toshkent vaqti, 5 daqiqa aniqlik bilan) rejalashtirish mumkin; qabul qiluvchilar ro’yxati yuborish paytida yangilanadi. Rejalashtirilgan xabarni tarixdagi “Bekor qilish” tugmasi bilan bekor qilasiz.' },
  { icon: '📅', title: 'Obunalar', body: 'Faol, 7 kun ichida tugaydigan va tugagan obunalar. Qo’lda uzaytirish (+30 yoki +N kun, mijozga xabar ketadi), eslatmani hozir yuborish, bekor qilish. Avtomatik eslatmalar har kuni 09:00 da.' },
  { icon: '👛', title: 'Balans harakatlari', body: 'Barcha balans o’zgarishlari: to’ldirish, xarid, cashback, referal, admin qo’shgan/yechgan. Oraliq, tur va mijoz bo’yicha filtr; tur bo’yicha jamlanma.' },
  { icon: '📜', title: 'Jurnal', body: 'Tizimdagi barcha muhim amallar: to’lov aniqlandi, qo’lda tasdiqlandi, yetkazildi, muddat o’tdi, obuna uzaytirildi va h.k. Buyurtma raqami yoki Telegram ID bo’yicha qidiruv.' },
  { icon: '⚠️', title: 'E’tibor talab qiladi (Dashboard)', body: 'Qo’lda ulash kerak bo’lgan, zaxira kutayotgan, yetkazishda xato bo’lgan, chek tekshirilayotgan buyurtmalar bitta joyda. «Yetkazish» tugmasi — login/parolni yozasiz, mijozga bot orqali ketadi va buyurtma yakunlanadi.' },
  { icon: '💵', title: 'To’lov keldi (qo’lda tasdiqlash)', body: 'Tizim to’lovni aniqlamagan bo’lsa-yu pul kelgan bo’lsa, 10 daqiqa ichida panelda yoki botdagi «To’lov keldi» tugmasi bilan tasdiqlaysiz — buyurtma oddiy to’lov kabi yetkaziladi. Muddati o’tgan buyurtmani tasdiqlab bo’lmaydi.' },
  { icon: '⚙️', title: 'Sozlamalar', body: 'Karta raqami, cashback foizi, referal bonus, min topup, to’lov kutish vaqti, texnik tanaffus rejimi (Mini App yopiladi, bot ishlaydi), welcome text, umumiy qoidalar, operatorlar. Bu yerda o’zgartirilgan narsa butun botga ta’sir qiladi.' },
  { icon: '👤', title: 'Operatorlar (rollar)', body: 'Egasi asosiy parol bilan (login bo’sh) kiradi va hamma narsani ko’radi. Operator login+parol bilan kiradi: buyurtmalarni tasdiqlaydi/rad etadi, qo’lda yetkazadi, inventar qo’shadi, leadlar va sharhlarni ko’radi, mijozga yozadi. Pul, sozlamalar, promokod, rejalar, kredensiallarni ochish, broadcast — faqat egasi.' },
];
function renderHelp() {
  const root = document.getElementById('helpAccordion');
  if (!root) return;
  root.innerHTML = HELP_ITEMS.map((h) => `
    <div class="accordion-item">
      <button type="button" class="accordion-header">
        <span class="accordion-title"><span class="accordion-ico">${h.icon}</span>${h.title}</span>
        <span class="accordion-caret">▸</span>
      </button>
      <div class="accordion-body">${h.body}</div>
    </div>`).join('');
}
document.getElementById('helpAccordion')?.addEventListener('click', (event) => {
  const header = event.target.closest('.accordion-header');
  if (!header) return;
  header.parentElement.classList.toggle('open');
});
renderHelp();
initSourceLinkGenerator();
initBundleEditor();

initApp().catch((error) => {
  document.getElementById('loginError').textContent = error.message;
});
