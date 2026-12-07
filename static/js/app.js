(() => {
  "use strict";

  const APP = document.getElementById("app");

  const state = {
    token: localStorage.getItem("token") || null,
    user: JSON.parse(localStorage.getItem("user") || "null"),
    clients: [],
    categories: { covered: [], needs_review: "", mileage_category: "", mileage_rate: 0, report_recipient: "" },
  };

  // ---------------- API helper ----------------

  async function api(path, { method = "GET", json, form } = {}) {
    const headers = {};
    if (state.token) headers["Authorization"] = "Bearer " + state.token;
    const opts = { method, headers };
    if (json !== undefined) {
      headers["Content-Type"] = "application/json";
      opts.body = JSON.stringify(json);
    } else if (form !== undefined) {
      opts.body = form; // FormData, browser sets content-type
    }
    const res = await fetch(path, opts);
    if (res.status === 401 && state.token) {
      // Only an already-logged-in session expiring counts as "please log in
      // again" — a 401 from /api/login or /api/register itself (no token was
      // ever attached) just means the credentials were wrong, and should be
      // shown as a normal form error instead of forcing a logout + re-render
      // that would blow away the error box before it can display anything.
      logout();
      throw new Error("Session expired. Please log in again.");
    }
    const contentType = res.headers.get("content-type") || "";
    if (!res.ok) {
      let message = "Request failed";
      if (contentType.includes("application/json")) {
        const data = await res.json().catch(() => ({}));
        message = data.error || message;
      }
      throw new Error(message);
    }
    if (contentType.includes("application/json")) return res.json();
    return res;
  }

  function logout() {
    state.token = null;
    state.user = null;
    localStorage.removeItem("token");
    localStorage.removeItem("user");
    navigate("#/login");
  }

  function saveSession(token, user) {
    state.token = token;
    state.user = user;
    localStorage.setItem("token", token);
    localStorage.setItem("user", JSON.stringify(user));
  }

  // ---------------- Router ----------------

  function navigate(hash) {
    if (location.hash === hash) render();
    else location.hash = hash;
  }

  window.addEventListener("hashchange", render);
  window.addEventListener("DOMContentLoaded", render);

  function currentRoute() {
    const hash = location.hash || "#/dashboard";
    const parts = hash.replace(/^#\//, "").split("/");
    return parts;
  }

  async function render() {
    if (!state.token) {
      const parts = currentRoute();
      if (parts[0] === "register") return renderAuth("register");
      return renderAuth("login");
    }

    const parts = currentRoute();
    try {
      if (parts[0] === "trips" && parts[1] === "new") {
        await renderNewTrip();
      } else if (parts[0] === "trips" && parts[1]) {
        await renderTripDetail(parseInt(parts[1], 10));
      } else {
        await renderDashboard();
      }
    } catch (err) {
      renderFatalError(err);
    }
  }

  function renderFatalError(err) {
    APP.innerHTML = `
      <div class="topbar"><div class="brand">Travel Expenses</div></div>
      <div class="screen">
        <div class="error-msg">${escapeHtml(err.message || "Something went wrong")}</div>
        <button class="btn btn-outline" style="margin-top:12px" onclick="location.hash='#/dashboard'; location.reload()">Back to dashboard</button>
      </div>`;
  }

  // ---------------- Helpers ----------------

  // Disables a button and swaps in a spinner + busy label while an async
  // action runs, so the app never looks like a tap didn't register. Returns
  // a restore function to call in a `finally` block.
  function setBusy(button, busyLabel) {
    if (!button || button.dataset.busy === "1") return () => {};
    button.dataset.busy = "1";
    button.dataset.originalHtml = button.innerHTML;
    button.disabled = true;
    button.innerHTML = `<span class="btn-spinner"></span>${escapeHtml(busyLabel)}`;
    return () => {
      if (button.dataset.busy !== "1") return;
      button.disabled = false;
      button.innerHTML = button.dataset.originalHtml;
      delete button.dataset.busy;
      delete button.dataset.originalHtml;
    };
  }

  function escapeHtml(str) {
    return String(str ?? "").replace(/[&<>"']/g, (c) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
    }[c]));
  }

  function fmtMoney(n) {
    return "$" + (Number(n) || 0).toFixed(2);
  }

  function fmtDate(d) {
    if (!d) return "";
    const [y, m, day] = d.split("-");
    const dt = new Date(Number(y), Number(m) - 1, Number(day));
    return dt.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
  }

  function statusDatesText(t) {
    return [
      t.submitted_at ? "Submitted " + fmtDate(t.submitted_at) : "",
      t.reimbursed_at ? "Reimbursed " + fmtDate(t.reimbursed_at) : "",
    ].filter(Boolean).join(" · ");
  }

  // The date on this device, not UTC (toISOString), which is already
  // "tomorrow" every evening in the Americas.
  function todayISO() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  }

  async function ensureLookups() {
    if (state.clients.length === 0) {
      state.clients = await api("/api/clients");
    }
    if (state.categories.covered.length === 0) {
      state.categories = await api("/api/categories");
    }
  }

  function topbar({ title, back, right }) {
    return `
      <div class="topbar">
        <div class="brand">
          ${back ? `<button class="back-btn" data-nav="${back}" aria-label="Back">&#8592;</button>` : ""}
          <span>${escapeHtml(title)}</span>
        </div>
        ${right || ""}
      </div>`;
  }

  function bindNavButtons(root) {
    root.querySelectorAll("[data-nav]").forEach((el) => {
      el.addEventListener("click", () => navigate(el.getAttribute("data-nav")));
    });
  }

  // ---------------- Auth views ----------------

  function renderAuth(mode) {
    const isLogin = mode === "login";
    APP.innerHTML = `
      <div class="center-screen">
        <div style="width:100%; max-width:380px;">
          <div style="text-align:center; margin-bottom:22px;">
            <div style="font-size:28px;">🧳</div>
            <h1>Travel Expenses</h1>
            <p class="muted">Log trip costs, tie them to a client, and report them fast.</p>
          </div>
          <div class="card">
            <h2>${isLogin ? "Log in" : "Create your account"}</h2>
            <div id="auth-error"></div>
            <form id="auth-form">
              ${isLogin ? "" : `
              <label>Full name
                <input type="text" name="name" autocomplete="name" required>
              </label>`}
              <label>Email
                <input type="email" name="email" autocomplete="email" placeholder="${isLogin ? "" : "you@medcurity.com"}" required>
              </label>
              <label>Password
                <input type="password" name="password" autocomplete="${isLogin ? "current-password" : "new-password"}" minlength="6" required>
              </label>
              <button class="btn btn-primary" type="submit">${isLogin ? "Log in" : "Sign up"}</button>
            </form>
            <div class="divider"></div>
            <button class="link-toggle" data-nav="${isLogin ? "#/register" : "#/login"}">
              ${isLogin ? `Need an account? <b>Sign up</b>` : `Already have an account? <b>Log in</b>`}
            </button>
          </div>
        </div>
      </div>`;

    bindNavButtons(APP);

    APP.querySelector("#auth-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const payload = Object.fromEntries(fd.entries());
      const errorBox = APP.querySelector("#auth-error");
      errorBox.innerHTML = "";
      const restore = setBusy(e.target.querySelector('button[type=submit]'), isLogin ? "Logging in…" : "Signing up…");
      try {
        const data = await api(isLogin ? "/api/login" : "/api/register", { method: "POST", json: payload });
        saveSession(data.token, data.user);
        navigate("#/dashboard");
      } catch (err) {
        errorBox.innerHTML = `<div class="error-msg">${escapeHtml(err.message)}</div>`;
        restore();
      }
    });
  }

  // ---------------- Dashboard ----------------

  async function renderDashboard() {
    APP.innerHTML = `
      ${topbar({
        title: "My Trips",
        right: `
          <span class="topbar-links">
            <button class="link-btn" data-action="per-diem">Per Diem Rates</button>
            <button class="link-btn" data-action="logout">Log out</button>
          </span>
        `,
      })}
      <div class="screen" id="dash-content">
        <div class="spinner"></div>
      </div>
      <div class="fab">
        <button class="btn btn-primary" data-nav="#/trips/new">+ New Trip</button>
      </div>`;

    bindNavButtons(APP);
    APP.querySelector('[data-action="logout"]').addEventListener("click", logout);
    APP.querySelector('[data-action="per-diem"]').addEventListener("click", openPerDiemModal);

    const trips = await api("/api/trips");
    const content = APP.querySelector("#dash-content");

    if (trips.length === 0) {
      content.innerHTML = `
        <div class="card empty-state">
          <p><strong>No trips yet.</strong></p>
          <p class="muted">Start a trip to log flights, lodging, meals, and other costs tied to a client.</p>
        </div>`;
      return;
    }

    const tripCardHtml = (t) => `
      <button class="trip-card" data-nav="#/trips/${t.id}">
        <div class="row1">
          <span class="client-name">${escapeHtml(t.client_name)}</span>
          <span class="amount">${fmtMoney(t.total)}</span>
        </div>
        <div class="dates">${escapeHtml(t.purpose || "Business trip")} &middot; ${fmtDate(t.start_date)} – ${fmtDate(t.end_date)}</div>
        <span class="status-badge status-${t.status}">${escapeHtml(t.status)}</span>
        ${statusDatesText(t) ? `<div class="dates">${statusDatesText(t)}</div>` : ""}
      </button>`;

    const FILTERS = ["all", ...TRIP_STATUSES];
    let currentFilter = "draft";

    // A trip belongs to the year it starts in. Defaults to the current year;
    // the current year is always offered even if it has no trips yet.
    const tripYear = (t) => (t.start_date || "").slice(0, 4);
    const thisYear = todayISO().slice(0, 4);
    const years = [...new Set([thisYear, ...trips.map(tripYear).filter(Boolean)])].sort().reverse();
    let currentYear = thisYear;

    function renderFiltered() {
      const yearTrips = currentYear === "all" ? trips : trips.filter((t) => tripYear(t) === currentYear);
      const filtered = currentFilter === "all" ? yearTrips : yearTrips.filter((t) => t.status === currentFilter);

      // Trips come back most-recent-first; show a handful by default and
      // let older ones stay tucked away instead of piling up on screen.
      const VISIBLE_DEFAULT = 5;
      const visible = filtered.slice(0, VISIBLE_DEFAULT);
      const older = filtered.slice(VISIBLE_DEFAULT);

      content.innerHTML = `
        <select class="year-select" data-action="filter-year" aria-label="Year">
          ${years.map((y) => `<option value="${y}" ${currentYear === y ? "selected" : ""}>${y}</option>`).join("")}
          <option value="all" ${currentYear === "all" ? "selected" : ""}>All years</option>
        </select>
        <div class="status-picker" style="margin-bottom:12px;">
          ${FILTERS.map((f) => `
            <button class="status-badge ${f === "all" ? "status-all" : "status-" + f} ${currentFilter === f ? "" : "status-inactive"}" data-action="filter-trips" data-filter="${f}">
              ${f === "all" ? "All" : f} ${f === "all" ? "" : `(${yearTrips.filter((t) => t.status === f).length})`}
            </button>
          `).join("")}
        </div>
        <div class="filter-total">
          <span>${currentFilter === "all" ? "Total, all trips" : `Total ${currentFilter}`}</span>
          <strong>${fmtMoney(filtered.reduce((sum, t) => sum + (t.total || 0), 0))}</strong>
        </div>
        ${filtered.length === 0
          ? `<p class="muted" style="text-align:center; padding:24px 0;">No ${currentFilter} trips.</p>`
          : visible.map(tripCardHtml).join("")}
        ${older.length > 0 ? `
          <button class="btn btn-outline btn-sm" data-action="show-older-trips" style="margin-bottom:10px;">
            Show ${older.length} older trip${older.length === 1 ? "" : "s"}
          </button>
          <div id="older-trips"></div>
        ` : ""}
      `;
      bindNavButtons(content);

      content.querySelector('[data-action="filter-year"]').addEventListener("change", (e) => {
        currentYear = e.target.value;
        renderFiltered();
      });

      content.querySelectorAll('[data-action="filter-trips"]').forEach((btn) => {
        btn.addEventListener("click", () => {
          currentFilter = btn.dataset.filter;
          renderFiltered();
        });
      });

      if (older.length > 0) {
        content.querySelector('[data-action="show-older-trips"]').addEventListener("click", (e) => {
          const olderContainer = content.querySelector("#older-trips");
          olderContainer.innerHTML = older.map(tripCardHtml).join("");
          bindNavButtons(olderContainer);
          e.target.remove();
        });
      }
    }

    renderFiltered();
  }

  // ---------------- New Trip ----------------

  async function renderNewTrip() {
    await ensureLookups();

    APP.innerHTML = `
      ${topbar({ title: "New Trip", back: "#/dashboard" })}
      <div class="screen">
        <div class="card">
          <div id="trip-error"></div>
          <form id="new-trip-form">
            <label>Client
              <input list="client-list" name="client_name" placeholder="Type or select a client" required>
              <datalist id="client-list">
                ${state.clients.map((c) => `<option value="${escapeHtml(c.name)}">`).join("")}
              </datalist>
            </label>
            <label>Trip purpose
              <input type="text" name="purpose" placeholder="e.g. HIPAA risk assessment on-site visit">
            </label>
            <div class="inline-row date-row">
              <label>Start date
                <input type="date" name="start_date" value="${todayISO()}" required>
              </label>
              <label>End date
                <input type="date" name="end_date" value="${todayISO()}" required>
              </label>
            </div>
            <button class="btn btn-primary" type="submit">Create Trip</button>
          </form>
        </div>
      </div>`;

    bindNavButtons(APP);

    APP.querySelector("#new-trip-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const payload = Object.fromEntries(fd.entries());
      const errorBox = APP.querySelector("#trip-error");
      errorBox.innerHTML = "";
      const restore = setBusy(e.target.querySelector('button[type=submit]'), "Creating…");
      try {
        const client = await api("/api/clients", { method: "POST", json: { name: payload.client_name.trim() } });
        state.clients = [];
        const trip = await api("/api/trips", {
          method: "POST",
          json: {
            client_id: client.id,
            purpose: payload.purpose,
            start_date: payload.start_date,
            end_date: payload.end_date,
          },
        });
        navigate("#/trips/" + trip.id);
      } catch (err) {
        errorBox.innerHTML = `<div class="error-msg">${escapeHtml(err.message)}</div>`;
        restore();
      }
    });
  }

  // ---------------- Trip Detail ----------------

  async function renderTripDetail(tripId) {
    await ensureLookups();
    APP.innerHTML = `
      ${topbar({ title: "Trip Details", back: "#/dashboard" })}
      <div class="screen" id="trip-content"><div class="spinner"></div></div>`;
    bindNavButtons(APP);

    const trip = await api(`/api/trips/${tripId}`);
    const content = APP.querySelector("#trip-content");
    content.innerHTML = tripDetailHtml(trip);
    bindTripDetailEvents(content, trip);
  }

  const TRIP_STATUSES = ["draft", "submitted", "reimbursed"];

  function tripDetailHtml(trip) {
    const expenses = trip.expenses || [];
    return `
      <div class="card">
        <div class="row1">
          <span class="client-name">${escapeHtml(trip.client_name)}</span>
          <span class="status-badge status-${trip.status}">${escapeHtml(trip.status)}</span>
        </div>
        <p class="muted" style="margin:4px 0 0">${escapeHtml(trip.purpose || "Business trip")}</p>
        <p class="muted" style="margin:2px 0 0">${fmtDate(trip.start_date)} – ${fmtDate(trip.end_date)}</p>
        <p class="muted" id="status-dates" style="margin:2px 0 0">${statusDatesText(trip)}</p>
        <button class="btn btn-outline btn-sm" data-action="edit-trip" style="margin-top:8px;">✏️ Edit trip</button>
        <div class="divider"></div>
        <div class="total-bar"><span>Total</span><span>${fmtMoney(trip.total)}</span></div>
        <div class="status-stepper" style="margin-top:10px;">
          ${TRIP_STATUSES.map((s) => `
            <button class="status-option ${trip.status === s ? "active status-option-" + s : ""}" data-action="set-status" data-status="${s}">
              ${s}
            </button>
          `).join("")}
        </div>
        <div class="save-indicator" id="status-save-indicator"></div>
      </div>

      <details class="card" style="padding-bottom:6px;">
        <summary style="cursor:pointer; font-weight:600; font-size:14px;">What's covered?</summary>
        <div class="rules-table">
          <div class="rules-col covered">
            <h4>✓ Covered</h4>
            <ul>
              <li>Flights, lodging, rental car / mileage</li>
              <li>Reasonable meals directly related to travel</li>
              <li>Parking, tolls, airport transportation</li>
              <li>Other direct, necessary trip costs</li>
            </ul>
          </div>
          <div class="rules-col not-covered">
            <h4>✗ Not covered</h4>
            <ul>
              <li>Alcohol &mdash; never covered</li>
              <li>Personal shopping, sightseeing, entertainment</li>
              <li>Costs from mixing in personal travel</li>
              <li>Anything you're not sure you can justify</li>
            </ul>
          </div>
        </div>
        <p class="muted" style="margin-top:8px;">Not sure an item qualifies? Log it anyway and flag it for review below &mdash; don't guess.</p>
      </details>

      <div class="card">
        <h3 style="margin:0 0 8px;">Expenses (${expenses.length})</h3>
        <div class="inline-row">
          <button class="btn btn-primary btn-sm" data-action="add-expense">📷 Add from receipt</button>
          <button class="btn btn-outline btn-sm" data-action="add-expense-manual">✏️ Add manually</button>
        </div>
        ${expenses.length === 0
          ? `<p class="muted" style="margin-top:8px;">Snap a receipt and the date/vendor/amount/category get filled in for you to confirm — or add an expense manually, handy for things like personal-car mileage that don't have a receipt.</p>`
          : `<div id="expense-list">${expenseListHtml(expenses)}</div>`}
      </div>

      <div class="card">
        <h3>Report</h3>
        ${trip.status === "draft" ? `
          <p class="muted">All done with this trip? Submitting marks it Submitted and sets up an email with the PDF report to send.</p>
          <div class="send-actions">
            <button class="btn btn-primary" data-action="submit-trip">Submit trip</button>
            <button class="btn btn-outline" data-action="download-report">Download PDF</button>
          </div>
        ` : `
          <p class="muted">Send the PDF report to whoever needs to review or reimburse this trip.</p>
          <div class="send-actions">
            <button class="btn btn-primary" data-action="email-report">Email report</button>
            <button class="btn btn-outline" data-action="download-report">Download PDF</button>
          </div>
        `}
      </div>

      <div class="card" style="border-color:#fecaca;">
        <button class="btn btn-danger" data-action="delete-trip">Delete Trip</button>
      </div>
    `;
  }

  const MEALS_CATEGORY = "Meals";

  // Expenses grouped by day (oldest first). Within a day they follow the
  // category order used in the Add Expense form, and each day shows its total
  // plus a meals total, handy for checking against the per diem meals rate.
  function expenseListHtml(expenses) {
    const order = [...state.categories.covered, state.categories.needs_review];
    const rank = (c) => { const i = order.indexOf(c); return i === -1 ? order.length : i; };
    const sorted = [...expenses].sort((a, b) =>
      a.date.localeCompare(b.date) || rank(a.category) - rank(b.category) || a.id - b.id);

    const days = new Map();
    for (const exp of sorted) {
      if (!days.has(exp.date)) days.set(exp.date, []);
      days.get(exp.date).push(exp);
    }

    const cents = (list) => list.reduce((sum, e) => sum + Math.round(e.amount * 100), 0) / 100;
    const dayLabel = (iso) => {
      const [y, m, d] = iso.split("-");
      return new Date(Number(y), Number(m) - 1, Number(d))
        .toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric", year: "numeric" });
    };

    return [...days].map(([date, rows]) => {
      const meals = rows.filter((e) => e.category === MEALS_CATEGORY);
      return `
        <div class="expense-day">
          <div class="expense-day-header">
            <span>${escapeHtml(dayLabel(date))}</span>
            <span>${fmtMoney(cents(rows))}</span>
          </div>
          ${meals.length ? `<div class="expense-day-meals"><span>Meals total (${meals.length} ${meals.length === 1 ? "expense" : "expenses"})</span><strong>${fmtMoney(cents(meals))}</strong></div>` : ""}
          ${rows.map(expenseRowHtml).join("")}
        </div>`;
    }).join("");
  }

  function expenseRowHtml(exp) {
    return `
      <div class="expense-row" data-expense-id="${exp.id}">
        ${exp.receipt_filename
          ? `<img class="receipt-thumb" data-action="view-receipt" data-src="/uploads/${encodeURIComponent(exp.receipt_filename)}?token=${encodeURIComponent(state.token)}" src="/uploads/${encodeURIComponent(exp.receipt_filename)}?token=${encodeURIComponent(state.token)}" alt="Receipt" style="cursor:pointer;" title="Tap to view full size">`
          : `<div class="receipt-thumb" style="display:flex;align-items:center;justify-content:center;color:#94a3b8;font-size:10px;">no<br>receipt</div>`}
        <div class="expense-main" style="flex:1;">
          <div class="cat">${escapeHtml(exp.category)}${exp.flagged ? `<span class="flag-badge">FLAGGED</span>` : ""}</div>
          <div class="vendor">${escapeHtml(exp.vendor || "")}</div>
          ${exp.miles != null || exp.notes ? `<div class="date">${[exp.miles != null ? `${exp.miles} mi` : "", exp.notes ? escapeHtml(exp.notes) : ""].filter(Boolean).join(" · ")}</div>` : ""}
          <div class="expense-actions">
            <button data-action="edit-expense" data-id="${exp.id}">Edit</button>
            <button class="danger" data-action="delete-expense" data-id="${exp.id}">Delete</button>
          </div>
        </div>
        <div class="expense-amount">${fmtMoney(exp.amount)}</div>
      </div>`;
  }

  function categoryOptions(selected) {
    const opts = [...state.categories.covered, state.categories.needs_review];
    return opts.map((c) => `<option value="${escapeHtml(c)}" ${c === selected ? "selected" : ""}>${escapeHtml(c)}</option>`).join("");
  }

  function openReceiptLightbox(src) {
    const backdrop = document.createElement("div");
    backdrop.className = "modal-backdrop";
    backdrop.style.alignItems = "center";
    // The close button is fixed to the viewport corner rather than
    // positioned relative to the image -- a tall receipt photo can fill
    // (or, with a mobile browser's address bar eating into the real
    // viewport height, exceed) the available height, which pushed a
    // button anchored just above the image off-screen and unreachable.
    backdrop.innerHTML = `
      <button data-lightbox-close aria-label="Close" style="position:fixed; top:16px; right:16px; width:40px; height:40px; border-radius:50%; background:white; border:1px solid var(--border); font-size:22px; line-height:1; color:var(--navy); cursor:pointer; z-index:60; box-shadow:0 2px 8px rgba(0,0,0,0.35);">&times;</button>
      <img src="${src}" style="max-width:94vw; max-height:88vh; border-radius:8px; display:block; box-shadow:0 10px 40px rgba(0,0,0,0.4);">
    `;
    backdrop.addEventListener("click", (e) => {
      if (e.target === backdrop) backdrop.remove();
    });
    backdrop.querySelector("[data-lightbox-close]").addEventListener("click", () => backdrop.remove());
    document.body.appendChild(backdrop);
  }

  function openEditTripModal(trip) {
    const modal = openModal(`
      <div class="modal-header">
        <h2 style="margin:0;">Edit trip</h2>
        <button class="modal-close" data-close aria-label="Cancel">&times;</button>
      </div>
      <div id="edit-trip-error"></div>
      <form id="edit-trip-form">
        <label>Client
          <input list="edit-client-list" name="client_name" value="${escapeHtml(trip.client_name)}" placeholder="Type or select a client" required>
          <datalist id="edit-client-list">
            ${state.clients.map((c) => `<option value="${escapeHtml(c.name)}">`).join("")}
          </datalist>
        </label>
        <label>Trip purpose
          <input type="text" name="purpose" value="${escapeHtml(trip.purpose || "")}" placeholder="e.g. HIPAA risk assessment on-site visit">
        </label>
        <div class="inline-row date-row">
          <label>Start date
            <input type="date" name="start_date" value="${escapeHtml(trip.start_date || "")}" required>
          </label>
          <label>End date
            <input type="date" name="end_date" value="${escapeHtml(trip.end_date || "")}" required>
          </label>
        </div>
        <div class="send-actions">
          <button class="btn btn-primary" type="submit">Save changes</button>
          <button class="btn btn-outline" type="button" data-close>Cancel</button>
        </div>
      </form>
    `);
    modal.querySelectorAll("[data-close]").forEach((b) => b.addEventListener("click", () => modal.remove()));

    modal.querySelector("#edit-trip-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const payload = Object.fromEntries(new FormData(e.target).entries());
      const errorBox = modal.querySelector("#edit-trip-error");
      errorBox.innerHTML = "";
      const restore = setBusy(e.target.querySelector('button[type=submit]'), "Saving…");
      try {
        const changes = {
          purpose: payload.purpose,
          start_date: payload.start_date,
          end_date: payload.end_date,
        };
        const clientName = payload.client_name.trim();
        if (clientName !== trip.client_name) {
          const client = await api("/api/clients", { method: "POST", json: { name: clientName } });
          state.clients = [];
          changes.client_id = client.id;
        }
        await api(`/api/trips/${trip.id}`, { method: "PATCH", json: changes });
        modal.remove();
        renderTripDetail(trip.id);
      } catch (err) {
        errorBox.innerHTML = `<div class="error-msg">${escapeHtml(err.message)}</div>`;
        restore();
      }
    });
  }

  function bindTripDetailEvents(root, trip) {
    root.querySelector('[data-action="edit-trip"]').addEventListener("click", () => openEditTripModal(trip));
    root.querySelector('[data-action="add-expense"]').addEventListener("click", () => openExpenseModal(trip.id));
    root.querySelector('[data-action="add-expense-manual"]').addEventListener("click", () => openExpenseModal(trip.id, null, { openPhotoPicker: false }));
    root.querySelector('[data-action="download-report"]').addEventListener("click", async (e) => {
      const restore = setBusy(e.currentTarget, "Generating…");
      try {
        await downloadReport(trip);
      } catch (err) {
        alert("Could not generate the report: " + err.message);
      } finally {
        restore();
      }
    });
    const submitBtn = root.querySelector('[data-action="submit-trip"]');
    if (submitBtn) {
      submitBtn.addEventListener("click", async (e) => {
        if ((trip.expenses || []).length === 0) {
          alert("Add at least one expense before submitting this trip.");
          return;
        }
        const restore = setBusy(e.currentTarget, "Preparing…");
        try {
          // Build the PDF before opening the window so its share button has
          // the file ready -- phones only allow sharing straight from a tap,
          // not after a wait. The trip isn't marked Submitted until the
          // person actually sends or downloads it in that window.
          openSendReportModal(trip, await fetchReport(trip), { submitting: true });
        } catch (err) {
          alert("Could not prepare the report: " + err.message);
        } finally {
          restore();
        }
      });
    }
    const emailBtn = root.querySelector('[data-action="email-report"]');
    if (emailBtn) {
      emailBtn.addEventListener("click", async (e) => {
        const restore = setBusy(e.currentTarget, "Preparing…");
        try {
          openSendReportModal(trip, await fetchReport(trip), { submitting: false });
        } catch (err) {
          alert("Could not generate the report: " + err.message);
        } finally {
          restore();
        }
      });
    }
    root.querySelector('[data-action="delete-trip"]').addEventListener("click", (e) => deleteTrip(trip.id, e.currentTarget));
    root.querySelectorAll('[data-action="set-status"]').forEach((btn) => {
      btn.addEventListener("click", async () => {
        const newStatus = btn.dataset.status;
        if (newStatus === trip.status) return;
        const stepper = btn.closest(".status-stepper");
        const restore = setBusy(btn, "…");
        try {
          const updated = await api(`/api/trips/${trip.id}`, { method: "PATCH", json: { status: newStatus, status_date: todayISO() } });
          trip.status = newStatus;
          trip.submitted_at = updated.submitted_at;
          trip.reimbursed_at = updated.reimbursed_at;
          root.querySelector("#status-dates").textContent = statusDatesText(trip);
          restore();
          // Patch the badge and stepper in place rather than re-rendering
          // the whole screen, so the "Saved" confirmation below actually
          // has a moment to be seen instead of being wiped out immediately.
          const topBadge = root.querySelector(".card > .row1 .status-badge");
          topBadge.className = `status-badge status-${newStatus}`;
          topBadge.textContent = newStatus;
          stepper.querySelectorAll(".status-option").forEach((optBtn) => {
            optBtn.className = `status-option${optBtn.dataset.status === newStatus ? ` active status-option-${newStatus}` : ""}`;
          });
          const indicator = root.querySelector("#status-save-indicator");
          indicator.textContent = "✓ Saved";
          indicator.classList.add("visible");
          clearTimeout(indicator._hideTimer);
          indicator._hideTimer = setTimeout(() => indicator.classList.remove("visible"), 1500);
        } catch (err) {
          alert("Could not update status: " + err.message);
          restore();
        }
      });
    });
    root.querySelectorAll('[data-action="view-receipt"]').forEach((img) => {
      img.addEventListener("click", () => openReceiptLightbox(img.dataset.src));
    });

    root.querySelectorAll('[data-action="edit-expense"]').forEach((btn) => {
      btn.addEventListener("click", () => {
        const exp = (trip.expenses || []).find((e) => e.id === parseInt(btn.dataset.id, 10));
        openExpenseModal(trip.id, exp);
      });
    });
    root.querySelectorAll('[data-action="delete-expense"]').forEach((btn) => {
      btn.addEventListener("click", (e) => deleteExpense(btn.dataset.id, trip.id, e.currentTarget));
    });
  }

  async function deleteTrip(tripId, button) {
    if (!confirm("Delete this trip and all its expenses? This can't be undone.")) return;
    const restore = setBusy(button, "Deleting…");
    try {
      await api(`/api/trips/${tripId}`, { method: "DELETE" });
      navigate("#/dashboard");
    } catch (err) {
      alert("Could not delete this trip: " + err.message);
      restore();
    }
  }

  async function deleteExpense(expenseId, tripId, button) {
    if (!confirm("Delete this expense?")) return;
    const restore = setBusy(button, "Deleting…");
    try {
      await api(`/api/expenses/${expenseId}`, { method: "DELETE" });
      renderTripDetail(tripId);
    } catch (err) {
      alert("Could not delete this expense: " + err.message);
      restore();
    }
  }

  // ---------------- Expense modal ----------------

  function openModal(innerHtml) {
    const backdrop = document.createElement("div");
    backdrop.className = "modal-backdrop";
    backdrop.innerHTML = `<div class="modal">${innerHtml}</div>`;
    backdrop.addEventListener("click", (e) => {
      if (e.target === backdrop) backdrop.remove();
    });
    document.body.appendChild(backdrop);
    return backdrop;
  }

  // ---------------- Per diem lookup ----------------

  function openPerDiemModal() {
    const modal = openModal(`
      <div class="modal-header">
        <h2 style="margin:0;">Per Diem Rates</h2>
        <button class="modal-close" data-close>&times;</button>
      </div>
      <form id="per-diem-form">
        <label>ZIP code, or city and state
          <input type="text" name="q" placeholder="e.g. 45402 or Dayton, Ohio" autocomplete="off" autocapitalize="off" required>
        </label>
        <label>Travel date
          <input type="date" name="date" value="${todayISO()}" required>
        </label>
        <button class="btn btn-primary" type="submit">Look up rates</button>
      </form>
      <div id="per-diem-result" style="margin-top:14px;"></div>
      <p class="muted" style="margin:14px 0 0;">Federal (GSA) rates for the continental U.S.
        &middot; <a href="https://www.gsa.gov/travel/plan-book/per-diem-rates" target="_blank" rel="noopener noreferrer">Full tables on GSA.gov</a></p>
    `);
    modal.querySelector("[data-close]").addEventListener("click", () => modal.remove());

    const form = modal.querySelector("#per-diem-form");
    const resultEl = modal.querySelector("#per-diem-result");
    const usd = (n) => "$" + (Number.isInteger(n) ? n : n.toFixed(2));

    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(form);
      const params = new URLSearchParams({ q: fd.get("q"), date: fd.get("date") });
      const restore = setBusy(form.querySelector('button[type=submit]'), "Looking up…");
      try {
        const r = await api(`/api/per-diem?${params}`);
        const place = r.is_standard ? "Standard rate" : escapeHtml(r.location);
        const where = [r.county && !r.is_standard ? escapeHtml(r.county) : "", r.state && !r.is_standard ? escapeHtml(r.state) : ""].filter(Boolean).join(", ");
        resultEl.innerHTML = `
          <div class="card" style="margin-bottom:0;">
            <div style="font-weight:700;">${place}</div>
            ${where ? `<div class="muted">${where}</div>` : ""}
            <div class="per-diem-figures">
              <div><div class="per-diem-amount">${usd(r.lodging)}</div><div class="muted">Lodging / night<br>(${escapeHtml(r.month)})</div></div>
              <div><div class="per-diem-amount">${usd(r.meals)}</div><div class="muted">Meals &amp; incidentals / day</div></div>
              <div><div class="per-diem-amount">${usd(r.first_last_day)}</div><div class="muted">First &amp; last travel day (75%)</div></div>
            </div>
            ${r.notes.map((n) => `<p class="muted" style="margin:10px 0 0;">${escapeHtml(n)}</p>`).join("")}
            <details style="margin-top:10px;">
              <summary class="muted" style="cursor:pointer;">Lodging for every month (FY${r.fiscal_year})</summary>
              <div class="per-diem-months">
                ${r.months.map((m) => `<div><span class="muted">${escapeHtml(m.short)}</span> ${usd(m.lodging)}</div>`).join("")}
              </div>
            </details>
          </div>`;
      } catch (err) {
        resultEl.innerHTML = `<div class="error-msg">${escapeHtml(err.message)}</div>`;
      } finally {
        restore();
      }
    });
  }

  function openExpenseModal(tripId, existing, { openPhotoPicker = true } = {}) {
    const isEdit = !!existing;
    const modal = openModal(`
      <div class="modal-header">
        <h2 style="margin:0;">${isEdit ? "Edit Expense" : "Add Expense"}</h2>
        <button class="modal-close" data-close>&times;</button>
      </div>
      <div id="receipt-banner" class="receipt-banner" role="status" aria-live="polite" hidden></div>
      <div id="expense-error"></div>
      <form id="expense-form">
        <label>Date
          <input type="date" name="date" value="${existing ? existing.date : todayISO()}" required>
        </label>
        <label>Category
          <select name="category" required>
            ${categoryOptions(existing ? existing.category : "")}
          </select>
        </label>
        <label>Vendor
          <input type="text" name="vendor" placeholder="e.g. Delta, Marriott, Uber" value="${existing ? escapeHtml(existing.vendor || "") : ""}">
        </label>
        <div id="miles-field" class="inline-row">
          <label>Miles driven
            <input type="number" name="miles" step="0.1" min="0.1" inputmode="decimal" value="${existing && existing.miles != null ? existing.miles : ""}">
          </label>
          <label>Rate per mile ($)
            <input type="number" name="mileage_rate" step="0.001" min="0.001" inputmode="decimal" value="${existing && existing.mileage_rate != null ? existing.mileage_rate : ""}">
          </label>
        </div>
        <div id="mileage-hint" class="muted" style="margin-top:-6px;"></div>
        <label id="amount-field">Amount (USD)
          <input type="number" name="amount" step="0.01" min="0.01" value="${existing ? existing.amount : ""}" required>
        </label>
        <label>Notes
          <textarea name="notes" placeholder="Any detail that helps whoever reviews this">${existing ? escapeHtml(existing.notes || "") : ""}</textarea>
        </label>
        <label class="checkbox-row">
          <input type="checkbox" name="flagged" ${existing && existing.flagged ? "checked" : ""}>
          <span>Flag for review &mdash; not sure this qualifies</span>
        </label>
        <label>Receipt photo
          <input type="file" id="receipt-input" name="receipt" accept="image/*,application/pdf">
        </label>
        <div id="receipt-preview-container"></div>
        <div id="receipt-raw-text"></div>
        ${existing && existing.receipt_filename ? `<p class="muted">Choosing a new file replaces the attached receipt.</p>` : ""}
        <button class="btn btn-primary" type="submit">${isEdit ? "Save Changes" : "Add Expense"}</button>
      </form>
    `);

    modal.querySelector("[data-close]").addEventListener("click", () => modal.remove());

    const form = modal.querySelector("#expense-form");
    const categorySelect = form.querySelector('select[name="category"]');
    categorySelect.addEventListener("change", () => {
      const flaggedBox = form.querySelector('input[name="flagged"]');
      if (categorySelect.value === state.categories.needs_review) {
        flaggedBox.checked = true;
      }
    });

    const milesField = form.querySelector("#miles-field");
    const milesInput = form.querySelector('input[name="miles"]');
    const mileageHint = form.querySelector("#mileage-hint");
    const amountField = form.querySelector("#amount-field");
    const amountInput = form.querySelector('input[name="amount"]');
    const rateInput = form.querySelector('input[name="mileage_rate"]');

    // Pre-filled with whatever rate the user last used (or the bootstrap
    // default for a first-timer), but stays editable per expense.
    const rateEdited = !!(existing && existing.mileage_rate != null);
    if (!rateEdited) rateInput.value = state.categories.mileage_rate.toFixed(3);
    rateInput.addEventListener("input", recomputeMileageAmount);

    function recomputeMileageAmount() {
      const miles = parseFloat(milesInput.value) || 0;
      const rate = parseFloat(rateInput.value) || 0;
      mileageHint.textContent = miles > 0 && rate > 0
        ? `${miles} mi × $${rate.toFixed(3)}/mi = ${fmtMoney(miles * rate)}`
        : `Default rate: $${state.categories.mileage_rate.toFixed(3)}/mile`;
      amountInput.value = miles > 0 && rate > 0 ? (miles * rate).toFixed(2) : "";
    }

    function updateMileageUI() {
      const isMileage = categorySelect.value === state.categories.mileage_category;
      milesField.style.display = isMileage ? "" : "none";
      mileageHint.style.display = isMileage ? "" : "none";
      amountField.style.display = isMileage ? "none" : "";
      milesInput.required = isMileage;
      rateInput.required = isMileage;
      amountInput.required = !isMileage;
      if (isMileage) recomputeMileageAmount();
    }

    categorySelect.addEventListener("change", updateMileageUI);
    milesInput.addEventListener("input", recomputeMileageAmount);
    updateMileageUI();

    const receiptInput = form.querySelector("#receipt-input");
    const receiptBanner = modal.querySelector("#receipt-banner");
    const receiptRawText = form.querySelector("#receipt-raw-text");

    // Lives at the top of the modal (sticky) rather than next to the file
    // input, which is usually scrolled out of view by the time the photo
    // is chosen -- people read a silent screen as a frozen one.
    const READING_MESSAGES = [
      "Squinting at your receipt…",
      "Asking the receipt what it's been up to…",
      "Counting the zeros very carefully…",
      "Receipts are wordier than they look. Still reading…",
      "Almost there. Probably.",
      "Big receipt. Still on it — hang tight.",
    ];
    let readingTimer = null;

    function stopReadingTimer() {
      if (readingTimer) clearInterval(readingTimer);
      readingTimer = null;
    }

    function showReceiptBanner(text, { busy = false } = {}) {
      stopReadingTimer();
      receiptBanner.hidden = false;
      receiptBanner.classList.toggle("busy", busy);
      receiptBanner.innerHTML = `${busy ? '<span class="receipt-banner-spinner"></span>' : ""}<span class="receipt-banner-text"></span>`;
      receiptBanner.querySelector(".receipt-banner-text").textContent = text;
    }

    function startReadingBanner() {
      let i = 0;
      showReceiptBanner(READING_MESSAGES[0], { busy: true });
      readingTimer = setInterval(() => {
        if (!document.body.contains(modal)) return stopReadingTimer();
        i = Math.min(i + 1, READING_MESSAGES.length - 1);
        receiptBanner.querySelector(".receipt-banner-text").textContent = READING_MESSAGES[i];
      }, 3000);
    }
    const receiptPreviewContainer = form.querySelector("#receipt-preview-container");
    let previewObjectUrl = null;

    // Revoke the blob URL whenever this modal goes away, regardless of which
    // of its several close paths (X button, backdrop tap, successful save)
    // triggered it.
    const cleanupObserver = new MutationObserver(() => {
      if (!document.body.contains(modal)) {
        if (previewObjectUrl) URL.revokeObjectURL(previewObjectUrl);
        cleanupObserver.disconnect();
      }
    });
    cleanupObserver.observe(document.body, { childList: true });

    function showReceiptPreview(src) {
      receiptPreviewContainer.innerHTML = `
        <div class="receipt-preview-wrap">
          <img class="receipt-preview-img" src="${src}" alt="Receipt preview">
          <div class="receipt-preview-hint">Tap the photo to view it larger</div>
        </div>`;
      receiptPreviewContainer.querySelector("img").addEventListener("click", () => openReceiptLightbox(src));
    }

    if (existing && existing.receipt_filename) {
      showReceiptPreview(`/uploads/${encodeURIComponent(existing.receipt_filename)}?token=${encodeURIComponent(state.token)}`);
    }

    receiptInput.addEventListener("change", async () => {
      const file = receiptInput.files[0];
      if (!file) return;

      // Show the photo itself immediately -- don't wait on the OCR call --
      // so there's always something to check the auto-filled fields against.
      if (file.type.startsWith("image/")) {
        if (previewObjectUrl) URL.revokeObjectURL(previewObjectUrl);
        previewObjectUrl = URL.createObjectURL(file);
        showReceiptPreview(previewObjectUrl);
      }

      startReadingBanner();
      receiptRawText.innerHTML = "";
      try {
        const parseForm = new FormData();
        parseForm.append("receipt", file);
        const result = await api("/api/receipts/parse", { method: "POST", form: parseForm });
        const methodLabel = result.source === "ai" ? "AI" : result.source === "ocr" ? "basic OCR" : "";
        if (!result.ocr_available) {
          showReceiptBanner("Couldn't auto-read this receipt — fill in the details below.");
          return;
        }
        let filledAny = false;
        if (result.date) {
          form.querySelector('input[name="date"]').value = result.date;
          filledAny = true;
        }
        if (result.vendor) {
          form.querySelector('input[name="vendor"]').value = result.vendor;
          filledAny = true;
        }
        if (result.amount) {
          form.querySelector('input[name="amount"]').value = Number(result.amount).toFixed(2);
          filledAny = true;
        }
        if (result.category) {
          categorySelect.value = result.category;
          categorySelect.dispatchEvent(new Event("change"));
          filledAny = true;
        }
        showReceiptBanner(filledAny
          ? `Filled in via ${methodLabel} — check it over and adjust anything that's wrong.`
          : `${methodLabel} couldn't make out the details on this receipt — fill them in below.`);
        if (result.raw_text) {
          receiptRawText.innerHTML = `
            <details style="margin-top:6px;">
              <summary class="muted" style="cursor:pointer;">What the ${methodLabel || "scanner"} read</summary>
              <pre style="white-space:pre-wrap; font-size:12px; background:var(--bg); border:1px solid var(--border); border-radius:8px; padding:8px; margin-top:6px; max-height:200px; overflow-y:auto;">${escapeHtml(result.raw_text)}</pre>
            </details>`;
        }
      } catch (err) {
        showReceiptBanner("Couldn't auto-read this receipt — fill in the details below.");
      }
    });

    if (!isEdit && openPhotoPicker) {
      receiptInput.click();
    }

    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const errorBox = modal.querySelector("#expense-error");
      errorBox.innerHTML = "";
      const fd = new FormData(form);
      // An unchecked checkbox submits no value at all, which is fine for
      // create (absent = default false) but breaks edit's partial-update:
      // the server only touches fields it receives, so omitting "flagged"
      // when unchecking it left the previous true value untouched. Always
      // send an explicit 0/1 so unchecking actually clears it.
      fd.set("flagged", form.querySelector('input[name="flagged"]').checked ? "1" : "0");
      const fileInput = form.querySelector('input[name="receipt"]');
      if (!fileInput.files.length) fd.delete("receipt");

      const restore = setBusy(form.querySelector('button[type=submit]'), isEdit ? "Saving…" : "Adding…");
      try {
        if (isEdit) {
          await api(`/api/expenses/${existing.id}`, { method: "PATCH", form: fd });
        } else {
          await api(`/api/trips/${tripId}/expenses`, { method: "POST", form: fd });
        }
        // Keep the cached default in sync so the next Add Expense in this
        // session pre-fills with the rate that was just used, without
        // needing a reload to re-fetch /api/categories.
        if (categorySelect.value === state.categories.mileage_category) {
          const savedRate = parseFloat(rateInput.value);
          if (savedRate > 0) state.categories.mileage_rate = savedRate;
        }
        modal.remove();
        renderTripDetail(tripId);
      } catch (err) {
        errorBox.innerHTML = `<div class="error-msg">${escapeHtml(err.message)}</div>`;
        restore();
      }
    });
  }

  // ---------------- Report ----------------

  async function fetchReport(trip) {
    const res = await api(`/api/trips/${trip.id}/report`);
    const blob = await res.blob();
    const filename = `expense-report-${(trip.client_name || "trip").replace(/[^a-z0-9]+/gi, "-")}-${trip.start_date}.pdf`;
    return { blob, filename };
  }

  function saveReport({ blob, filename }) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }

  async function downloadReport(trip) {
    const report = await fetchReport(trip);
    saveReport(report);
    return report.filename;
  }

  // The app can't send mail or see whether it was sent without holding mail
  // credentials -- so this hands the PDF to the phone's share sheet, which
  // attaches it to a new email, and leaves addressing and sending to the
  // person. Where sharing isn't available (most computers) it falls back to
  // a plain download.
  function openSendReportModal(trip, report, { submitting }) {
    const recipient = state.categories.report_recipient || "";
    const subject = `Expense report: ${trip.client_name} (${fmtDate(trip.start_date)} – ${fmtDate(trip.end_date)})`;
    const body = [
      "Hi,",
      "",
      `My expense report for ${trip.client_name}${trip.purpose ? " (" + trip.purpose + ")" : ""}, ${fmtDate(trip.start_date)} – ${fmtDate(trip.end_date)}, is ready. Total: ${fmtMoney(trip.total)}.`,
      "",
      "I've attached the PDF report.",
      "",
      "Thanks,",
      (state.user && state.user.name) || "",
    ].join("\r\n");

    const file = new File([report.blob], report.filename, { type: "application/pdf" });
    const canShareFile = !!(navigator.canShare && navigator.canShare({ files: [file] }));
    const to = recipient ? `<strong>${escapeHtml(recipient)}</strong>` : "your recipient";

    const modal = openModal(`
      <div class="modal-header">
        <h2 style="margin:0;">${submitting ? "Submit trip" : "Send report"}</h2>
        <button class="modal-close" data-close aria-label="Cancel">&times;</button>
      </div>
      <p class="muted" id="send-intro" style="margin-top:0;">Email the report to ${to}.${submitting ? " The trip is marked Submitted once you send it &mdash; cancel to go back and finish up first." : ""}</p>
      <div class="send-actions">
        ${canShareFile ? `
          <button class="btn btn-primary" data-action="share-pdf">Email report with PDF attached</button>
          <p class="muted" id="send-hint" style="margin:0;">Pick your email app (Mail, Outlook…), then enter ${to} as the recipient and send.</p>
        ` : `
          <button class="btn btn-primary" data-action="save-pdf">${submitting ? "Download PDF &amp; submit" : "Download PDF"}</button>
          <p class="muted" id="send-hint" style="margin:0;">Then attach it to an email to ${to} and send.</p>
        `}
        <button class="btn btn-outline" id="send-cancel" data-close>Cancel</button>
      </div>
    `);
    modal.querySelectorAll("[data-close]").forEach((b) => b.addEventListener("click", () => modal.remove()));

    let marked = !submitting;
    async function markSubmitted() {
      if (marked) return true;
      try {
        await api(`/api/trips/${trip.id}`, { method: "PATCH", json: { status: "submitted", status_date: todayISO() } });
      } catch (err) {
        alert("The report went out, but the trip couldn't be marked Submitted: " + err.message + ". Set it with the status buttons.");
        return false;
      }
      marked = true;
      trip.status = "submitted";
      renderTripDetail(trip.id);
      return true;
    }

    const saveBtn = modal.querySelector('[data-action="save-pdf"]');
    if (saveBtn) {
      saveBtn.addEventListener("click", async () => {
        saveReport(report);
        if (await markSubmitted() && submitting) {
          modal.querySelector("h2").textContent = "Trip submitted";
          modal.querySelector("#send-intro").innerHTML = "&#10003; Marked Submitted.";
          modal.querySelector("#send-hint").innerHTML = `Attach the PDF you just downloaded to an email to ${to} and send it.`;
          saveBtn.innerHTML = "Download PDF again";
          modal.querySelector("#send-cancel").textContent = "Done";
        }
      });
    }
    const shareBtn = modal.querySelector('[data-action="share-pdf"]');
    if (shareBtn) {
      shareBtn.addEventListener("click", async () => {
        try {
          await navigator.share({ files: [file], title: subject, text: body });
        } catch (err) {
          // Backing out of the share sheet counts as not sending: stay here
          // with the trip untouched so they can retry or cancel.
          if (err.name !== "AbortError") alert("Couldn't open sharing on this device. Go back and use Download PDF instead.");
          return;
        }
        await markSubmitted();
        modal.remove();
      });
    }
  }

  render();
})();
