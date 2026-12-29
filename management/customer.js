'use strict';
const form = document.getElementById('customer-form'), f = form.elements;
const notice = document.getElementById('notice'), records = document.getElementById('records');
const tomorrow = new Date(Date.now()+32*3600000).toISOString().slice(0,10);
f.date.value=tomorrow;
let requestId='', sequence=0, pending=false;
const names={print:'3D 打印加工',laser:'激光加工',group:'团体活动',booking:'体验预约'};
const statuses={submitted:'等待门店确认',quoted:'已报价',pending_payment:'待付款',confirmed:'已确认',processing:'制作中',ready:'待领取',completed:'已完成',cancelled:'已取消',expired:'已过期',refund_requested:'待核对退款',refund_recorded:'已登记退款'};
async function call(action,payload={}) {
  const res = await fetch('/api/customer',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action,payload})});
  const result = await res.json();
  if (!res.ok || !result.ok) throw Error(result.error?.message || '提交失败，请重试');
  return result.data;
}
function showError(err) {notice.textContent=err.message;}
async function loadSlots() {
  const version=++sequence;
  const booking=f.type.value==='booking';
  document.getElementById('booking').hidden=!booking;
  document.getElementById('requirement').hidden=booking;
  f.requirements.required=!booking;
  if (!booking) return;
  f.slotId.replaceChildren();
  try {
    const {slots}=await call('availability',{serviceId:f.serviceId.value,date:f.date.value,people:Number(f.people.value)});
    if(version!==sequence) return;
    for(const slot of slots) {
      const opt=new Option(slot.start+'–'+slot.end+' · 余 '+slot.remaining+' 位',slot.id);
      opt.disabled=!slot.enabled; f.slotId.add(opt);
    }
    f.slotId.value=slots.find(s=>s.enabled)?.id||'';
  } catch(err) {if(version===sequence) showError(err);}
}
async function orders() {
  const {orders}=await call('listOrders');
  records.replaceChildren();
  if(!orders.length) {records.textContent='还没有提交测试单。';return;}
  for(const order of orders) {
    const row=document.createElement('article'); row.className='customer-record';
    const title=document.createElement('strong'), meta=document.createElement('div'); meta.className='order-meta';
    title.textContent=(order.serviceName || names[order.type])+' · '+(statuses[order.status] || order.status);
    let amount='';
    if(Number.isInteger(order.quoteCents)) amount=' · 报价 ¥'+(order.quoteCents/100).toFixed(2);
    meta.textContent=order.id+amount;
    row.append(title,meta); records.append(row);
  }
}
form.addEventListener('input',()=>{requestId='';});
for(const field of [f.type,f.date,f.people,f.serviceId]) field.addEventListener('change',loadSlots);
document.getElementById('refresh').onclick=()=>orders().catch(showError);
form.onsubmit=async e=>{
  e.preventDefault(); if(pending)return;
  const booking=f.type.value==='booking';
  if(booking&&!f.slotId.value) {notice.textContent='请选择可预约的场次';return;}
  requestId||='customer-'+crypto.randomUUID();
  const payload={requestId,contact:{name:f.name.value,phone:f.phone.value},acceptedTerms:f.accepted.checked};
  if(booking) Object.assign(payload,{serviceId:f.serviceId.value,people:Number(f.people.value),slotId:f.slotId.value,date:f.date.value});
  else Object.assign(payload,{type:f.type.value,requirements:f.requirements.value,files:[]});
  pending=true; const submit=document.getElementById('submit'); submit.disabled=true;
  try {
    await call(booking?'createBooking':'createInquiry',payload);
    notice.textContent='已提交，可在门店后台查看。';requestId='';f.requirements.value='';f.accepted.checked=false;
    await orders(); if(booking) await loadSlots();
  } catch(err){showError(err);} finally{pending=false;submit.disabled=false;}
};
(async()=>{
  const {services}=await call('bootstrap');
  for(const service of services) f.serviceId.add(new Option(service.name,service.id));
  await orders();
})().catch(showError);
