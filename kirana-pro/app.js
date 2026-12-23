import { initializeApp } from "https://www.gstatic.com/firebasejs/11.10.0/firebase-app.js";
import { getAuth, onAuthStateChanged, signInWithEmailAndPassword, createUserWithEmailAndPassword, signOut } from "https://www.gstatic.com/firebasejs/11.10.0/firebase-auth.js";
import { getDatabase, ref, onValue, get, set, update, remove } from "https://www.gstatic.com/firebasejs/11.10.0/firebase-database.js";
import { getFunctions, httpsCallable } from "https://www.gstatic.com/firebasejs/11.10.0/firebase-functions.js";

/* Replace with Firebase Console > Project settings > Your apps > Web app config.
   Firebase web config is not a secret. Database rules and Authentication protect data. */
const firebaseConfig = {
  apiKey: "YOUR_FIREBASE_WEB_API_KEY",
  authDomain: "YOUR_PROJECT_ID.firebaseapp.com",
  databaseURL: "https://YOUR_PROJECT_ID-default-rtdb.firebaseio.com",
  projectId: "YOUR_PROJECT_ID",
  appId: "YOUR_FIREBASE_APP_ID"
};

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getDatabase(app);
const functions = getFunctions(app, "asia-south1");
const createBillSecure = httpsCallable(functions, "createBill");
const settlePaymentSecure = httpsCallable(functions, "settlePayment");

let uid = null, products = {}, customers = {}, bills = {}, settings = {};
let cart = [], isRegister = false, toastTimer;
const $ = id => document.getElementById(id);
const money = n => new Intl.NumberFormat("en-IN",{style:"currency",currency:"INR"}).format(Number(n||0));
const path = p => `shops/${uid}/${p}`;
const safe = s => String(s ?? "").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const entries = obj => Object.entries(obj || {}).map(([id,value])=>({id,...value}));
const dateKey = () => new Date().toLocaleDateString("en-CA",{timeZone:"Asia/Kolkata"});
const toast = msg => { $("toast").textContent=msg; $("toast").classList.add("show"); clearTimeout(toastTimer); toastTimer=setTimeout(()=>$("toast").classList.remove("show"),3200); };
const t = (en,te) => localStorage.getItem("kiranaLang")==="te" ? te : en;

$("toggleAuth").onclick = () => { isRegister=!isRegister; $("authSubmit").textContent=isRegister?"Create account":"Sign in"; $("toggleAuth").textContent=isRegister?"Already registered? Sign in":"New here? Create shop account"; };
$("authForm").addEventListener("submit",async e=>{
  e.preventDefault(); $("authSubmit").disabled=true;
  try {
    const email=$("authEmail").value.trim(), password=$("authPassword").value;
    if(isRegister) await createUserWithEmailAndPassword(auth,email,password);
    else await signInWithEmailAndPassword(auth,email,password);
  } catch(err){toast(err.message);}
  finally{$("authSubmit").disabled=false;}
});
$("signOut").onclick=()=>signOut(auth);
onAuthStateChanged(auth, async user=>{
  if(!user){$("authScreen").classList.remove("hidden");$("appShell").classList.add("hidden");return;}
  uid=user.uid; $("authScreen").classList.add("hidden"); $("appShell").classList.remove("hidden");
  $("userAvatar").textContent=(user.email||"K").charAt(0).toUpperCase();
  await ensureShop();
  subscribeData();
});

async function ensureShop(){
  const r=ref(db,path(""));
  const snap=await get(r);
  if(!snap.exists()) await set(r,{products:{},customers:{},bills:{},payments:{},settings:{shopName:"My Kirana Store",language:"en"}});
}
function subscribeData(){
  ["products","customers","bills","settings"].forEach(key=>{
    onValue(ref(db,path(key)),snap=>{
      const value=snap.val()||{};
      if(key==="settings") settings=value; else if(key==="products") products=value; else if(key==="customers") customers=value; else bills=value;
      renderAll();
    },err=>toast("Database error: "+err.message));
  });
}
function renderAll(){renderDashboard();renderProducts();renderCustomers();renderBillProducts();renderCart();renderBills();renderReports();fillCustomerSelect();loadSettings();}
function nav(page){
  document.querySelectorAll(".page").forEach(p=>p.classList.toggle("active",p.id===`page-${page}`));
  document.querySelectorAll(".nav-item[data-page]").forEach(b=>b.classList.toggle("active",b.dataset.page===page));
  $("pageHeading").textContent=document.querySelector(`[data-page="${page}"]`)?.innerText.trim()||page;
  $("sidebar").classList.remove("open");
}
document.querySelectorAll(".nav-item[data-page]").forEach(b=>b.onclick=()=>nav(b.dataset.page));
document.querySelectorAll("[data-goto]").forEach(b=>b.onclick=()=>nav(b.dataset.goto));
$("mobileMenu").onclick=()=>$("sidebar").classList.toggle("open");
document.querySelectorAll("[data-close]").forEach(b=>b.onclick=()=>$(b.dataset.close).close());
$("todayLabel").textContent=new Date().toLocaleDateString("en-IN",{weekday:"long",day:"numeric",month:"long"}).toUpperCase();

/* PRODUCT CRUD */
$("addProductBtn").onclick=()=>openProduct();
function openProduct(p=null){
  $("productModalTitle").textContent=p?"Edit product":"Add product";
  $("editProductId").value=p?.id||"";
  $("modalProductName").value=p?.name||"";
  $("modalProductSku").value=p?.sku||"";
  $("modalProductUnit").value=p?.unit||"pcs";
  $("modalBuyPrice").value=p?.buyPrice??"";
  $("modalSellPrice").value=p?.sellPrice??"";
  $("modalStock").value=p?.stock??"";
  $("modalLowStock").value=p?.lowStock??5;
  $("productDialog").showModal();
}
$("productModalForm").onsubmit=async e=>{
  e.preventDefault();
  const id=$("editProductId").value||crypto.randomUUID();
  const data={name:$("modalProductName").value.trim(),sku:$("modalProductSku").value.trim(),unit:$("modalProductUnit").value,buyPrice:Number($("modalBuyPrice").value),sellPrice:Number($("modalSellPrice").value),stock:Number($("modalStock").value),lowStock:Number($("modalLowStock").value||5),updatedAt:Date.now()};
  if(!data.name||data.sellPrice<=0||data.stock<0||data.buyPrice<0){toast("Please check product details.");return;}
  try{await set(ref(db,path(`products/${id}`)),{...data,createdAt:products[id]?.createdAt||Date.now()});$("productDialog").close();toast("Product saved.");}
  catch(err){toast(err.message);}
};
function renderProducts(){
  const q=($("productSearch")?.value||"").toLowerCase(), list=entries(products).filter(p=>(p.name||"").toLowerCase().includes(q)||(p.sku||"").toLowerCase().includes(q));
  $("productCount").textContent=`${list.length} products`;
  $("productsTable").innerHTML=list.map(p=>`<tr><td><b class="customer-cell">${safe(p.name)}</b><div class="sub-cell">${safe(p.unit)}</div></td><td>${safe(p.sku||"—")}</td><td>${money(p.buyPrice)}</td><td>${money(p.sellPrice)}</td><td><span class="status ${p.stock<=p.lowStock?"due":"paid"}">${p.stock} ${safe(p.unit)}</span></td><td><button class="btn btn-light btn-sm" data-edit-product="${p.id}">Edit</button> <button class="btn btn-light btn-sm" data-delete-product="${p.id}">Delete</button></td></tr>`).join("")||`<tr><td colspan="6">No products yet.</td></tr>`;
  document.querySelectorAll("[data-edit-product]").forEach(b=>b.onclick=()=>openProduct(products[b.dataset.editProduct]));
  document.querySelectorAll("[data-delete-product]").forEach(b=>b.onclick=async()=>{if(confirm("Delete this product?"))await remove(ref(db,path(`products/${b.dataset.deleteProduct}`)));});
}
$("productSearch").oninput=renderProducts;

/* CUSTOMER CRUD + CONSENT */
$("addCustomerBtn").onclick=()=>openCustomer();
function openCustomer(c=null){
  $("customerModalTitle").textContent=c?"Edit customer":"Add customer";
  $("editCustomerId").value=c?.id||"";
  $("modalCustomerName").value=c?.name||"";
  $("modalCustomerPhone").value=c?.phone||"";
  $("modalCustomerEmail").value=c?.email||"";
  $("waConsent").checked=!!c?.whatsappConsent;
  $("smsConsent").checked=!!c?.smsConsent;
  $("customerDialog").showModal();
}
$("customerModalForm").onsubmit=async e=>{
  e.preventDefault();
  const id=$("editCustomerId").value||crypto.randomUUID();
  const phone=$("modalCustomerPhone").value.trim();
  if(!/^\+[1-9]\d{7,14}$/.test(phone)){toast("Use international format, e.g. +919876543210.");return;}
  const old=customers[id]||{};
  const data={name:$("modalCustomerName").value.trim(),phone,email:$("modalCustomerEmail").value.trim(),whatsappConsent:$("waConsent").checked,smsConsent:$("smsConsent").checked,createdAt:old.createdAt||Date.now(),updatedAt:Date.now()};
  try{await set(ref(db,path(`customers/${id}`)),data);$("customerDialog").close();toast("Customer saved.");}
  catch(err){toast(err.message);}
};
function renderCustomers(){
  const q=($("customerSearch")?.value||"").toLowerCase();
  const list=entries(customers).filter(c=>(c.name||"").toLowerCase().includes(q)||(c.phone||"").includes(q));
  $("customersTable").innerHTML=list.map(c=>{
    const due=entries(bills).filter(b=>b.customerId===c.id).reduce((s,b)=>s+Number(b.pending||0),0);
    return `<tr><td><b class="customer-cell">${safe(c.name)}</b><div class="sub-cell">${safe(c.email||"")}</div></td><td>${safe(c.phone)}</td><td><b>${money(due)}</b></td><td>${c.whatsappConsent?'<span class="status paid">WA ✓</span>':'<span class="status due">WA —</span>'} ${c.smsConsent?'<span class="status paid">SMS ✓</span>':'<span class="status due">SMS —</span>'}</td><td><button class="btn btn-light btn-sm" data-edit-customer="${c.id}">Edit</button></td></tr>`;
  }).join("")||`<tr><td colspan="5">No customers yet.</td></tr>`;
  document.querySelectorAll("[data-edit-customer]").forEach(b=>b.onclick=()=>openCustomer(customers[b.dataset.editCustomer]));
}
$("customerSearch").oninput=renderCustomers;
function fillCustomerSelect(){
  $("billCustomerSelect").innerHTML='<option value="">Walk-in customer</option>'+entries(customers).map(c=>`<option value="${c.id}">${safe(c.name)} · ${safe(c.phone)}</option>`).join("");
}

/* POS */
function renderBillProducts(){
  const q=($("billProductSearch")?.value||"").toLowerCase();
  $("billProductGrid").innerHTML=entries(products).filter(p=>(p.name||"").toLowerCase().includes(q)||(p.sku||"").toLowerCase().includes(q)).map(p=>`<button class="product-tile" data-add-cart="${p.id}" ${p.stock<=0?"disabled":""}><b>${safe(p.name)}</b><strong>${money(p.sellPrice)}</strong><small>${p.stock} ${safe(p.unit)} available</small></button>`).join("")||'<p class="muted">No matching products.</p>';
  document.querySelectorAll("[data-add-cart]").forEach(b=>b.onclick=()=>addToCart(b.dataset.addCart));
}
$("billProductSearch").oninput=renderBillProducts;
function addToCart(id){
  const p=products[id];if(!p||p.stock<=0)return;
  const item=cart.find(x=>x.productId===id);
  if(item){if(item.qty+1>p.stock){toast("Not enough stock.");return;}item.qty++;}
  else cart.push({productId:id,name:p.name,unit:p.unit,price:Number(p.sellPrice),buyPrice:Number(p.buyPrice||0),qty:1});
  renderCart();
}
function renderCart(){
  $("cartItems").innerHTML=cart.length?cart.map((x,i)=>`<div class="cart-line"><div><b>${safe(x.name)}</b><small>${money(x.price)} × ${x.qty} = ${money(x.price*x.qty)}</small></div><div class="qty-control"><button data-qty-minus="${i}">−</button><span>${x.qty}</span><button data-qty-plus="${i}">+</button></div><button class="remove" data-remove-cart="${i}">Remove</button></div>`).join(""):'<div class="empty-state">Your cart is empty</div>';
  document.querySelectorAll("[data-qty-minus]").forEach(b=>b.onclick=()=>changeQty(Number(b.dataset.qtyMinus),-1));
  document.querySelectorAll("[data-qty-plus]").forEach(b=>b.onclick=()=>changeQty(Number(b.dataset.qtyPlus),1));
  document.querySelectorAll("[data-remove-cart]").forEach(b=>b.onclick=()=>{cart.splice(Number(b.dataset.removeCart),1);renderCart();});
  calculateCart();
}
function changeQty(i,delta){const x=cart[i],p=products[x.productId];if(!x)return;const next=x.qty+delta;if(next<1){cart.splice(i,1);}else if(next>p.stock){toast("Stock limit reached.");return;}else x.qty=next;renderCart();}
function calculateCart(){
  const subtotal=cart.reduce((s,x)=>s+x.price*x.qty,0),discount=Math.max(0,Number($("billDiscount").value)||0),total=Math.max(0,subtotal-discount),paid=Math.max(0,Number($("amountPaid").value)||0);
  $("cartSubtotal").textContent=money(subtotal);$("cartTotal").textContent=money(total);$("balanceDue").textContent=money(Math.max(0,total-paid));$("completeSale").disabled=!cart.length||paid>total;
}
$("billDiscount").oninput=calculateCart;$("amountPaid").oninput=calculateCart;
$("completeSale").onclick=async()=>{
  const customerId=$("billCustomerSelect").value;
  const paid=Number($("amountPaid").value)||0,discount=Number($("billDiscount").value)||0;
  if(!cart.length)return;
  if(!customerId&&paid<cart.reduce((s,x)=>s+x.price*x.qty,0)-discount){toast("Select a customer for credit billing.");return;}
  $("completeSale").disabled=true;
  try{
    const result=await createBillSecure({customerId:customerId||null,items:cart.map(x=>({productId:x.productId,qty:x.qty})),discount,paid});
    cart=[];$("billDiscount").value=0;$("amountPaid").value=0;renderCart();
    const billId=result.data.billId;
    toast("Bill created successfully.");
    const snap=await get(ref(db,path(`bills/${billId}`)));
    if(snap.exists())showInvoice({id:billId,...snap.val()});
  }catch(err){toast(err.message||"Could not create bill.");}
  finally{$("completeSale").disabled=false;}
};

/* BILLS, PAYMENT HISTORY, REMINDERS STATUS */
function renderBills(){
  const list=entries(bills).sort((a,b)=>(b.createdAt||0)-(a.createdAt||0));
  $("recentBills").innerHTML=list.slice(0,7).map(b=>`<tr><td>#${safe(b.billNo||b.id.slice(0,7))}</td><td><b class="customer-cell">${safe(b.customerName||"Walk-in")}</b></td><td>${new Date(b.createdAt).toLocaleDateString("en-IN")}</td><td>${money(b.total)}</td><td><span class="status ${b.pending<=0?"paid":"due"}">${b.pending<=0?"Paid":"Due"}</span></td></tr>`).join("")||'<tr><td colspan="5">No bills yet.</td></tr>';
  $("billsTable").innerHTML=list.map(b=>`<tr><td>#${safe(b.billNo||b.id.slice(0,7))}</td><td>${new Date(b.createdAt).toLocaleDateString("en-IN")}</td><td>${safe(b.customerName||"Walk-in")}</td><td>${money(b.total)}</td><td>${money(b.paid)}</td><td><b>${money(b.pending)}</b></td><td><span class="status ${b.pending<=0?"paid":"due"}">${b.pending<=0?"Paid":"Pending"}</span></td><td><button class="btn btn-light btn-sm" data-view-bill="${b.id}">View</button>${b.pending>0?` <button class="btn btn-primary btn-sm" data-settle="${b.id}">Settle</button>`:""}</td></tr>`).join("")||'<tr><td colspan="8">No bills yet.</td></tr>';
  document.querySelectorAll("[data-view-bill]").forEach(b=>b.onclick=()=>showInvoice({id:b.dataset.viewBill,...bills[b.dataset.viewBill]}));
  document.querySelectorAll("[data-settle]").forEach(b=>b.onclick=()=>settleBill(b.dataset.settle));
}
async function settleBill(billId){
  const bill=bills[billId];if(!bill||bill.pending<=0)return;
  const raw=prompt(`Pending: ${money(bill.pending)}\nEnter payment received:`);
  if(raw===null)return;const amount=Number(raw);
  if(!Number.isFinite(amount)||amount<=0||amount>bill.pending){toast("Enter a valid amount.");return;}
  try{await settlePaymentSecure({billId,amount,mode:"cash"});toast("Payment recorded.");}catch(e){toast(e.message);}
}
function showInvoice(b){
  const shop=settings.shopName||"Kirana Shop";
  $("invoiceContent").innerHTML=`<div class="invoice"><h2>${safe(shop)}</h2><p class="muted">${safe(settings.shopAddress||"")}</p><hr><div class="invoice-meta"><div><b>Bill:</b> ${safe(b.billNo||b.id)}</div><div><b>Date:</b> ${new Date(b.createdAt).toLocaleString("en-IN")}</div><div><b>Customer:</b> ${safe(b.customerName||"Walk-in")}</div><div><b>Phone:</b> ${safe(b.customerPhone||"—")}</div></div><table><thead><tr><th>Item</th><th>Qty</th><th>Rate</th><th>Amount</th></tr></thead><tbody>${(b.items||[]).map(x=>`<tr><td>${safe(x.name)}</td><td>${x.qty}</td><td>${money(x.price)}</td><td>${money(x.price*x.qty)}</td></tr>`).join("")}</tbody></table><div class="invoice-total"><div><span>Subtotal</span><b>${money(b.subtotal)}</b></div><div><span>Discount</span><b>${money(b.discount)}</b></div><div><span>Total</span><b>${money(b.total)}</b></div><div><span>Paid</span><b>${money(b.paid)}</b></div><div><span>Balance</span><b>${money(b.pending)}</b></div></div><hr><p class="muted">Thank you. Visit again!</p></div>`;
  $("billDialog").showModal();
}
$("printInvoice").onclick=()=>window.print();

/* DASHBOARD + REPORTS */
function renderDashboard(){
  const all=entries(bills),today=dateKey(),todayBills=all.filter(b=>new Date(b.createdAt).toLocaleDateString("en-CA",{timeZone:"Asia/Kolkata"})===today);
  $("statSales").textContent=money(todayBills.reduce((s,b)=>s+b.total,0));
  $("statCollected").textContent=money(todayBills.reduce((s,b)=>s+b.paid,0));
  $("statOutstanding").textContent=money(all.reduce((s,b)=>s+b.pending,0));
  $("statLowStock").textContent=entries(products).filter(p=>Number(p.stock)<=Number(p.lowStock??5)).length;
  $("lowStockList").innerHTML=entries(products).filter(p=>Number(p.stock)<=Number(p.lowStock??5)).slice(0,6).map(p=>`<div class="stock-row"><div><b>${safe(p.name)}</b><small>${safe(p.unit)}</small></div><span class="stock-count">${p.stock} left</span></div>`).join("")||'<p class="muted">All products are sufficiently stocked.</p>';
}
function renderReports(){
  const all=entries(bills),sales=all.reduce((s,b)=>s+b.total,0),collected=all.reduce((s,b)=>s+b.paid,0),due=all.reduce((s,b)=>s+b.pending,0),profit=all.reduce((s,b)=>s+(b.items||[]).reduce((a,x)=>a+(x.price-x.buyPrice)*x.qty,0),0);
  $("reportSales").textContent=money(sales);$("reportCollected").textContent=money(collected);$("reportDue").textContent=money(due);$("reportProfit").textContent=money(profit);
  const days={};all.forEach(b=>{const k=new Date(b.createdAt).toLocaleDateString("en-IN");days[k]=(days[k]||0)+b.total;});
  const rows=Object.entries(days).slice(-7).reverse(),max=Math.max(1,...rows.map(x=>x[1]));
  $("dailyReport").innerHTML=rows.map(([day,value])=>`<div class="daily-row"><b>${safe(day)}</b><div class="bar-bg"><div class="bar-fill" style="width:${value/max*100}%"></div></div><strong>${money(value)}</strong></div>`).join("")||'<p class="muted">No sales data yet.</p>';
}
$("exportCsv").onclick=()=>{
  const rows=[["Bill No","Date","Customer","Total","Paid","Pending"],...entries(bills).map(b=>[b.billNo||b.id,new Date(b.createdAt).toISOString(),b.customerName,b.total,b.paid,b.pending])];
  const csv=rows.map(row=>row.map(v=>`"${String(v??"").replace(/"/g,'""')}"`).join(",")).join("\n");
  const a=document.createElement("a");a.href=URL.createObjectURL(new Blob([csv],{type:"text/csv"}));a.download="kirana-bills.csv";a.click();URL.revokeObjectURL(a.href);
};

/* SETTINGS + LANGUAGE */
function loadSettings(){
  $("shopName").value=settings.shopName||"";$("shopPhone").value=settings.shopPhone||"";$("shopAddress").value=settings.shopAddress||"";
  $("languageSelect").value=localStorage.getItem("kiranaLang")||settings.language||"en";
}
$("saveSettings").onclick=async()=>{
  try{await update(ref(db,path("settings")),{shopName:$("shopName").value.trim(),shopPhone:$("shopPhone").value.trim(),shopAddress:$("shopAddress").value.trim()});toast("Settings saved.");}
  catch(e){toast(e.message);}
};
const translations={
  te:{welcome:"మీ దుకాణం, మీ నియంత్రణలో.",loginHint:"ఉత్పత్తులు, బిల్లులు మరియు కస్టమర్ బకాయిలను నిర్వహించండి.",email:"ఈమెయిల్",password:"పాస్‌వర్డ్",dashboard:"డాష్‌బోర్డ్",newBill:"కొత్త బిల్లు",products:"ఉత్పత్తులు",customers:"కస్టమర్లు",bills:"బిల్లులు & చెల్లింపులు",reports:"నివేదికలు",settings:"సెట్టింగులు",workspace:"మీ వర్క్‌స్పేస్",secureData:"సురక్షిత దుకాణ డేటా",signOut:"సైన్ అవుట్",overview:"వ్యాపార అవలోకనం",overviewHint:"ఈరోజు మీ దుకాణంలో జరుగుతున్న విషయాలు.",createBill:"బిల్లు సృష్టించండి",todaysSales:"ఈరోజు అమ్మకాలు",billedValue:"మొత్తం బిల్లు విలువ",collected:"వసూలైన మొత్తం",paymentsReceived:"అందిన చెల్లింపులు",outstanding:"బకాయి మొత్తం",customerCredit:"కస్టమర్ బకాయి",lowStock:"తక్కువ స్టాక్",itemsNeedRestock:"మళ్లీ కొనాల్సిన వస్తువులు",recentBills:"ఇటీవలి బిల్లులు",latestTransactions:"తాజా లావాదేవీలు",viewAll:"అన్నీ చూడండి",stockWatch:"స్టాక్ గమనిక",stockWatchHint:"తక్కువగా ఉన్న ఉత్పత్తులు",inventory:"ఇన్వెంటరీ",inventoryHint:"ఉత్పత్తులు, ధరలు మరియు స్టాక్ నిర్వహించండి.",addProduct:"ఉత్పత్తి జోడించండి",customerBook:"కస్టమర్ వివరాలు",customerBookHint:"సంప్రదింపు వివరాలు, అనుమతి మరియు బకాయిలు.",addCustomer:"కస్టమర్ జోడించండి",checkout:"బిల్లింగ్",checkoutHint:"బిల్లు సృష్టించి చెల్లింపును నమోదు చేయండి.",liveInventory:"లైవ్ స్టాక్",selectProducts:"ఉత్పత్తులు ఎంచుకోండి",selectProductsHint:"కార్ట్‌లో చేర్చడానికి ఉత్పత్తిపై నొక్కండి.",currentBill:"ప్రస్తుత బిల్లు",subtotal:"ఉప మొత్తం",discount:"తగ్గింపు",total:"మొత్తం",amountReceived:"అందిన మొత్తం",balanceDue:"చెల్లించాల్సిన బకాయి",completeSale:"అమ్మకం పూర్తి చేయండి",billNote:"స్టాక్ మరియు బిల్లు Firebaseలో భద్రపరచబడతాయి.",reportsHint:"అమ్మకాలు మరియు వసూళ్ల సారాంశం.",allTimeSales:"మొత్తం అమ్మకాలు",allTimeCollected:"మొత్తం వసూళ్లు",allTimeDue:"మొత్తం బకాయి",estimatedGrossProfit:"అంచనా స్థూల లాభం",dailySales:"రోజువారీ అమ్మకాలు",settingsHint:"దుకాణ వివరాలు మరియు రిమైండర్ సెట్టింగులు.",shopProfile:"దుకాణ వివరాలు",shopName:"దుకాణం పేరు",shopPhone:"దుకాణం ఫోన్",shopAddress:"చిరునామా",saveSettings:"సెట్టింగులు సేవ్ చేయండి",reminderSettings:"రిమైండర్ సెట్టింగులు",reminderInfo:"5వ రోజు నుండి బకాయి బిల్లులను బ్యాకెండ్ ప్రతిరోజూ ఉదయం 9 గంటలకు తనిఖీ చేస్తుంది.",channels:"చానెల్స్",reminderTime:"సమయం",billNo:"బిల్లు నం.",customer:"కస్టమర్",date:"తేదీ",amount:"మొత్తం",status:"స్థితి",product:"ఉత్పత్తి",sku:"SKU / బార్‌కోడ్",buyPrice:"కొనుగోలు ధర",sellPrice:"అమ్మకపు ధర",stock:"స్టాక్",action:"చర్య",phone:"ఫోన్",balance:"బకాయి"}
};
function applyLanguage(lang){
  localStorage.setItem("kiranaLang",lang);
  const dict=translations[lang]||{};
  document.querySelectorAll("[data-i18n]").forEach(el=>{const key=el.dataset.i18n;if(dict[key])el.textContent=dict[key];});
}
$("languageSelect").onchange=e=>applyLanguage(e.target.value);
applyLanguage(localStorage.getItem("kiranaLang")||"en");
