const $ = (s) => document.querySelector(s);
$("#year").textContent = new Date().getFullYear();
$("#menuToggle").addEventListener("click", () => $("#nav").classList.toggle("open"));
document.querySelectorAll("#nav a").forEach(a => a.addEventListener("click", () => $("#nav").classList.remove("open")));

$("#ticketForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const btn = $("#submitBtn"), status = $("#formStatus");
  btn.disabled = true; btn.textContent = "SENDING...";
  status.textContent = "";
  const data = Object.fromEntries(new FormData(e.currentTarget).entries());
  try {
    const r = await fetch("/api/tickets", { method:"POST", headers:{"content-type":"application/json"}, body:JSON.stringify(data) });
    const result = await r.json();
    if (!r.ok) throw new Error(result.error || "Could not submit your request.");
    status.textContent = `Request received successfully. Your ticket ID is ${result.id}. Keep this ID for your records.`;
    status.className = "form-status success";
    e.currentTarget.reset();
  } catch(err) {
    status.textContent = err.message;
    status.className = "form-status error";
  } finally { btn.disabled = false; btn.innerHTML = 'SEND REQUEST <span>↗</span>'; }
});

let adminToken = "";
$("#adminLogin").addEventListener("click", async () => {
  const token = $("#adminToken").value;
  const area = $("#adminArea");
  area.innerHTML = "Checking access...";
  try {
    const r = await fetch("/api/admin/login", {method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({token})});
    const d = await r.json(); if(!r.ok) throw new Error(d.error);
    adminToken = token; await loadTickets();
  } catch(e) { area.textContent = e.message; }
});
async function adminFetch(url, options={}) {
  const r = await fetch(url, {...options, headers:{ "content-type":"application/json", "x-admin-token":adminToken, ...(options.headers||{}) }});
  const d = await r.json(); if(!r.ok) throw new Error(d.error || "Request failed"); return d;
}
async function loadTickets() {
  const area = $("#adminArea");
  try {
    const {tickets} = await adminFetch("/api/admin/tickets");
    area.innerHTML = `<h3>SUPPORT INBOX · ${tickets.length} TICKETS</h3>` + (tickets.length ? tickets.map(t => `
      <article class="ticket-item" data-id="${escapeHtml(t.id)}">
        <h4>${escapeHtml(t.id)} — ${escapeHtml(t.subject)}</h4>
        <small>${escapeHtml(t.name)} · ${escapeHtml(t.email)} · ${escapeHtml(t.category)} · ${new Date(t.createdAt).toLocaleString()}</small>
        <p>${escapeHtml(t.message)}</p>
        <label>Status <select class="status"><option ${t.status==="Open"?"selected":""}>Open</option><option ${t.status==="In progress"?"selected":""}>In progress</option><option ${t.status==="Closed"?"selected":""}>Closed</option></select></label>
        <button class="save-status">SAVE STATUS</button>
        <div class="replies">${(t.replies||[]).map(x=>`<p><b>${escapeHtml(x.author)}:</b> ${escapeHtml(x.message)}</p>`).join("")}</div>
        <div class="ticket-reply"><input class="reply-text" placeholder="Write a staff reply"><button class="send-reply">SEND REPLY</button></div>
      </article>`).join("") : "<p>No tickets yet.</p>");
    area.querySelectorAll(".ticket-item").forEach(card => {
      const id = card.dataset.id;
      card.querySelector(".save-status").onclick = async () => { try { await adminFetch(`/api/admin/tickets/${id}`,{method:"PATCH",body:JSON.stringify({status:card.querySelector(".status").value})}); await loadTickets(); } catch(e){alert(e.message);} };
      card.querySelector(".send-reply").onclick = async () => { try { await adminFetch(`/api/admin/tickets/${id}/replies`,{method:"POST",body:JSON.stringify({message:card.querySelector(".reply-text").value})}); await loadTickets(); } catch(e){alert(e.message);} };
    });
  } catch(e) { area.textContent = e.message; }
}
function escapeHtml(value) { return String(value).replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c])); }
