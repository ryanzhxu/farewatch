import { AIRPORT_CITY_NAMES } from "../lib/airports";

export function renderAdminPage(): string {
  return `<!DOCTYPE html>
<html>
<head>
<meta charset="UTF-8">
<title>Farewatch Admin</title>
<style>
  body { font-family: Arial, Helvetica, sans-serif; background: #f7f4ee; color: #1c1a17; margin: 0; padding: 24px; }
  h1 { font-family: Georgia, serif; font-weight: normal; font-size: 24px; }
  table { width: 100%; border-collapse: collapse; margin-top: 12px; background: white; }
  th, td { text-align: left; padding: 8px; border-bottom: 1px solid #e3ddce; font-size: 13px; }
  th { color: #8a8172; text-transform: uppercase; letter-spacing: 0.5px; }
  td.nowrap { white-space: nowrap; }
  td.destCell { max-width: 180px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  tbody tr { transition: background-color 0.15s ease; }
  tbody tr:hover { background-color: #faf7ef; }
  button { background: #1c1a17; color: #f7f4ee; border: none; border-radius: 4px; padding: 6px 12px; cursor: pointer; font-size: 13px; transition: transform 0.12s ease, box-shadow 0.12s ease, background-color 0.12s ease; }
  button:hover { transform: translateY(-1px); box-shadow: 0 3px 8px rgba(28,26,23,0.2); }
  button:active { transform: translateY(0); box-shadow: none; }
  button.secondary { background: none; color: #1c1a17; border: 1px solid #e3ddce; }
  button.secondary:hover { background: #f1ece0; box-shadow: none; }
  input, select { padding: 6px; border: 1px solid #e3ddce; border-radius: 3px; font-size: 13px; transition: border-color 0.12s ease, box-shadow 0.12s ease; }
  input:focus, select:focus { outline: none; border-color: #1c1a17; box-shadow: 0 0 0 2px rgba(28,26,23,0.1); }
  label { display: block; margin-top: 10px; font-size: 13px; color: #8a8172; }
  #formOverlay { display: none; position: fixed; inset: 0; background: rgba(0,0,0,0.3); align-items: center; justify-content: center; }
  #formBox { background: white; padding: 24px; border-radius: 6px; width: 480px; max-height: 90vh; overflow-y: auto; animation: formIn 0.15s ease; }
  @keyframes formIn { from { opacity: 0; transform: translateY(-6px); } to { opacity: 1; transform: none; } }
  .cityRow { display: flex; gap: 8px; align-items: center; margin-top: 4px; }
  .actions { display: flex; flex-wrap: wrap; gap: 8px 6px; }
  .actions button { min-width: 72px; text-align: center; }
  .badge { display: inline-flex; align-items: center; gap: 5px; padding: 3px 10px; border-radius: 12px; font-size: 12px; font-weight: bold; }
  .badge::before { content: ""; width: 6px; height: 6px; border-radius: 50%; }
  .badge-active { background: #e4f3e6; color: #1f7a33; }
  .badge-active::before { background: #2fa84f; animation: pulse 1.6s infinite; }
  .badge-paused { background: #f1ece0; color: #8a8172; }
  .badge-paused::before { background: #b8ad98; }
  @keyframes pulse { 0%, 100% { box-shadow: 0 0 0 0 rgba(47,168,79,0.45); } 50% { box-shadow: 0 0 0 4px rgba(47,168,79,0); } }
</style>
</head>
<body>
<h1>Farewatch Admin</h1>
<button onclick="openForm()">+ New Watch</button>

<table id="watchTable">
  <thead>
    <tr><th>Name</th><th>Destination</th><th>Window</th><th>Cap</th><th>Weight</th><th>Status</th><th>Actions</th></tr>
  </thead>
  <tbody id="watchRows"></tbody>
</table>

<h3>Budget split (active watches)</h3>
<table id="budgetTable">
  <thead><tr><th>Watch</th><th>Weight</th><th>Calls/day</th><th>Est. days to first sweep</th></tr></thead>
  <tbody id="budgetRows"></tbody>
</table>

<div id="formOverlay">
  <div id="formBox">
    <h3 id="formTitle">New Watch</h3>
    <form id="watchForm">
      <input type="hidden" id="watchId">
      <label>Name</label>
      <input type="text" id="name" required style="width:100%">
      <label>Origin</label>
      <input type="text" id="origin" required style="width:100px" value="YVR">
      <label>Destination</label>
      <div>
        <label style="display:inline;"><input type="radio" name="destType" value="cities" checked onchange="toggleDestType()"> Cities</label>
        <label style="display:inline; margin-left:12px;"><input type="radio" name="destType" value="country" onchange="toggleDestType()"> Country</label>
      </div>
      <div id="citiesSection">
        <div id="cityRows"></div>
        <button type="button" class="secondary" onclick="addCityRow()">+ add city</button>
      </div>
      <div id="countrySection" style="display:none;">
        <input type="text" id="country" placeholder="e.g. Japan" style="width:100%">
      </div>
      <label>Depart window</label>
      <input type="date" id="departStart" required> to <input type="date" id="departEnd" required>
      <label>Return window</label>
      <input type="date" id="returnStart" required> to <input type="date" id="returnEnd" required>
      <label>Price cap (CAD)</label>
      <input type="number" id="maxPriceCad" required style="width:100px">
      <label>Alert recipient email (blank = you)</label>
      <input type="email" id="recipientEmail" style="width:100%">
      <label>Priority weight</label>
      <input type="number" id="priorityWeight" value="1" min="1" style="width:60px">
      <label><input type="checkbox" id="reportEverySearch"> Report every search to my inbox, even non-deals (never sent to the recipient above)</label>
      <details style="margin-top:12px;">
        <summary style="cursor:pointer; color:#8a8172; text-transform:uppercase; font-size:11px;">Advanced (weekend-trip rules)</summary>
        <label><input type="checkbox" id="requireSaturdayArrival"> Must land Saturday (no Friday hotel)</label>
        <label>Also alert if X% below rolling median (blank = off)</label>
        <input type="number" id="medianThresholdPct" step="0.01" min="0" max="1" style="width:100px">
        <label>Pool type</label>
        <select id="poolType">
          <option value="">(none -- simple watch)</option>
          <option value="priority">priority (checked every tick)</option>
          <option value="regular">regular (cursor-rotated)</option>
        </select>
      </details>
      <div style="margin-top:16px;">
        <button type="submit">Save Watch</button>
        <button type="button" class="secondary" onclick="closeForm()">Cancel</button>
      </div>
    </form>
  </div>
</div>

<script>
let watches = [];
const AIRPORT_CITY_NAMES = ${JSON.stringify(AIRPORT_CITY_NAMES)};

async function loadWatches() {
  const res = await fetch("/admin/api/watches");
  const data = await res.json();
  watches = data.watches;
  const sorted = [...data.watches].sort((a, b) => Number(b.active) - Number(a.active));
  renderTable(sorted);
  renderBudget(data.budgetSplit);
}

function destinationLabel(w) {
  return w.destinationType === "country" ? w.country : w.cities.map(c => AIRPORT_CITY_NAMES[c.code] ?? c.code).join(", ");
}

function formatDate(iso) {
  return new Date(iso + "T00:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

function windowLabel(w) {
  return \`\${formatDate(w.departStart)} \\u2013 \${formatDate(w.returnEnd)}\`;
}

function statusBadge(w) {
  return w.active
    ? '<span class="badge badge-active">Active</span>'
    : '<span class="badge badge-paused">Paused</span>';
}

function renderTable(rows) {
  const tbody = document.getElementById("watchRows");
  tbody.innerHTML = rows.map(w => \`
    <tr>
      <td>\${w.name}</td>
      <td class="destCell" title="\${destinationLabel(w)}">\${destinationLabel(w)}</td>
      <td class="nowrap">\${windowLabel(w)}</td>
      <td>$\${w.maxPriceCad}</td>
      <td>\${w.priorityWeight}</td>
      <td>\${statusBadge(w)}</td>
      <td class="actions">
        <button class="secondary" onclick="openForm('\${w.id}')">Edit</button>
        <button class="secondary" onclick="pauseResume('\${w.id}', \${!w.active})">\${w.active ? "Pause" : "Resume"}</button>
        <button class="secondary" onclick="runNow('\${w.id}')">Run now</button>
        <button class="secondary" onclick="deleteWatchRow('\${w.id}')">Delete</button>
      </td>
    </tr>\`).join("");
}

function renderBudget(rows) {
  const tbody = document.getElementById("budgetRows");
  tbody.innerHTML = rows.map(r => \`
    <tr>
      <td>\${r.name}</td>
      <td>\${r.weight}</td>
      <td>\${r.callsPerDay}</td>
      <td>\${r.estimatedDaysToFirstSweep ?? "--"}</td>
    </tr>\`).join("");
}

function addCityRow(code, nearby) {
  const div = document.createElement("div");
  div.className = "cityRow";
  div.innerHTML = \`<input type="text" class="cityCode" placeholder="code" value="\${code ?? ""}" style="width:80px">
    <label style="display:inline; margin:0;"><input type="checkbox" class="cityNearby" \${nearby ? "checked" : ""}> nearby</label>
    <button type="button" class="secondary" onclick="this.parentElement.remove()">remove</button>\`;
  document.getElementById("cityRows").appendChild(div);
}

function toggleDestType() {
  const type = document.querySelector('input[name="destType"]:checked').value;
  document.getElementById("citiesSection").style.display = type === "cities" ? "block" : "none";
  document.getElementById("countrySection").style.display = type === "country" ? "block" : "none";
}

function openForm(id) {
  document.getElementById("watchForm").reset();
  document.getElementById("cityRows").innerHTML = "";
  document.getElementById("watchId").value = "";
  document.getElementById("formTitle").textContent = id ? "Edit Watch" : "New Watch";

  const watch = id ? watches.find(w => w.id === id) : null;
  if (watch) {
    document.getElementById("watchId").value = watch.id;
    document.getElementById("name").value = watch.name;
    document.getElementById("origin").value = watch.origin;
    document.querySelector(\`input[name="destType"][value="\${watch.destinationType}"]\`).checked = true;
    if (watch.destinationType === "country") {
      document.getElementById("country").value = watch.country ?? "";
    } else {
      watch.cities.forEach(c => addCityRow(c.code, c.nearby));
    }
    document.getElementById("departStart").value = watch.departStart;
    document.getElementById("departEnd").value = watch.departEnd;
    document.getElementById("returnStart").value = watch.returnStart;
    document.getElementById("returnEnd").value = watch.returnEnd;
    document.getElementById("maxPriceCad").value = watch.maxPriceCad;
    document.getElementById("recipientEmail").value = watch.recipientEmail ?? "";
    document.getElementById("priorityWeight").value = watch.priorityWeight;
    document.getElementById("reportEverySearch").checked = watch.reportEverySearch;
    document.getElementById("requireSaturdayArrival").checked = watch.requireSaturdayArrival;
    document.getElementById("medianThresholdPct").value = watch.medianThresholdPct ?? "";
    document.getElementById("poolType").value = watch.poolType ?? "";
  } else {
    addCityRow();
  }
  toggleDestType();
  document.getElementById("formOverlay").style.display = "flex";
}

function closeForm() {
  document.getElementById("formOverlay").style.display = "none";
}

async function submitForm(e) {
  e.preventDefault();
  const destType = document.querySelector('input[name="destType"]:checked').value;
  let destinations, nearbyCodes;
  if (destType === "country") {
    destinations = [document.getElementById("country").value];
    nearbyCodes = [];
  } else {
    const rows = [...document.querySelectorAll("#cityRows .cityRow")];
    destinations = rows.map(r => r.querySelector(".cityCode").value).filter(Boolean);
    nearbyCodes = rows.filter(r => r.querySelector(".cityNearby").checked).map(r => r.querySelector(".cityCode").value);
  }

  const medianVal = document.getElementById("medianThresholdPct").value;
  const body = {
    name: document.getElementById("name").value,
    origin: document.getElementById("origin").value,
    destinationType: destType,
    destinations,
    nearbyCodes,
    departStart: document.getElementById("departStart").value,
    departEnd: document.getElementById("departEnd").value,
    returnStart: document.getElementById("returnStart").value,
    returnEnd: document.getElementById("returnEnd").value,
    maxPriceCad: Number(document.getElementById("maxPriceCad").value),
    recipientEmail: document.getElementById("recipientEmail").value || undefined,
    priorityWeight: Number(document.getElementById("priorityWeight").value),
    reportEverySearch: document.getElementById("reportEverySearch").checked,
    requireSaturdayArrival: document.getElementById("requireSaturdayArrival").checked,
    medianThresholdPct: medianVal ? Number(medianVal) : undefined,
    poolType: document.getElementById("poolType").value || undefined,
  };

  const id = document.getElementById("watchId").value;
  const res = await fetch(id ? \`/admin/api/watches/\${id}\` : "/admin/api/watches", {
    method: id ? "PUT" : "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const err = await res.json();
    alert("Error: " + err.error);
    return;
  }
  closeForm();
  loadWatches();
}

async function pauseResume(id, makeActive) {
  await fetch(\`/admin/api/watches/\${id}/\${makeActive ? "resume" : "pause"}\`, { method: "POST" });
  loadWatches();
}

async function runNow(id) {
  await fetch(\`/admin/api/watches/\${id}/run-now\`, { method: "POST" });
  alert("Ran one check for this watch.");
  loadWatches();
}

async function deleteWatchRow(id) {
  if (!confirm("Delete this watch?")) return;
  await fetch(\`/admin/api/watches/\${id}\`, { method: "DELETE" });
  loadWatches();
}

document.getElementById("watchForm").addEventListener("submit", submitForm);
document.getElementById("formOverlay").addEventListener("click", (e) => {
  if (e.target.id === "formOverlay") closeForm();
});
loadWatches();
</script>
</body>
</html>`;
}
