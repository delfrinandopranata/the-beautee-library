'use strict';
const el = id => document.getElementById(id);
const list = [
  ['Potong & tata rambut','Cut & finish','Rani',60,180000],
  ['Warna rambut','Hair colour','Rani',90,300000],
  ['Manikur gel','Gel manicure','Mira',60,160000],
  ['Bentuk alis','Brow shaping','Ayu',30,90000],
  ['Lentik bulu mata','Lash lift','Ayu',60,190000]
];
const dates = [['Selasa, 12 Januari 2027','Tuesday, 12 January 2027'],['Rabu, 13 Januari 2027','Wednesday, 13 January 2027'],['Kamis, 14 Januari 2027','Thursday, 14 January 2027']];
let en=0, chosen=0, day=0, hour=0;
const tr=(id,enText)=>en?enText:id;
const money=n=>'Rp'+n.toLocaleString('id-ID');
const show=(id,value)=>{el(id).textContent=value};
function times(){
  const start=540+(chosen+day)%3*30;
  return [0,120,300,420].map(m=>m+start).filter(t=>t+list[chosen][3]+10<=1080)
}
const clock=m=>String(Math.floor(m/60)).padStart(2,'0')+':'+String(m%60).padStart(2,'0');
function selectTime(){
  [...el('times').children].forEach((n,i)=>n.setAttribute('aria-pressed',String(hour===i)));
  const s=list[chosen], t=times()[hour], range=clock(t)+'–'+clock(t+s[3])+' WIB';
  show('recap',money(s[4])+' · '+range);
  show('details',s[en]+' · '+s[2]+'\n'+dates[day][en]+'\n'+range+'\n'+money(s[4])+'\n\n'+el('note').textContent);
}
function refresh(){
  hour=0;
  [...el('menu').children].forEach((n,i)=>n.setAttribute('aria-pressed',String(chosen===i)));
  el('times').replaceChildren(...times().map((t,i)=>{
    const button=document.createElement('button');button.textContent=clock(t);button.onclick=()=>{hour=i;selectTime()};return button;
  }));selectTime();
}
function render(){
  document.documentElement.lang=en?'en':'id';
  show('language',tr('English','Indonesia'));show('label',tr('Studio kecantikan','Beauty studio'));
  show('headline',tr('Waktu untuk dirimu.','A little time for you.'));
  show('anchor',tr('Pilih layanan ↓','Choose a service ↓'));show('services',tr('Layanan kami','Our services'));
  show('appointment',tr('Jadwal kunjungan','Your appointment'));show('when',tr('Tanggal dan jam · WIB','Date and time · WIB'));
  show('action',tr('Tinjau pilihan','Review selection'));show('title',tr('Ringkasan kunjungan','Visit summary'));
  show('note',tr('Contoh saja. Jadwal dan harga fiktif. Tidak ada reservasi atau pembayaran.','Preview only. Sample times and prices. No reservation or payment is made.'));
  show('close',tr('Kembali','Back'));
  el('menu').replaceChildren(...list.map((s,i)=>{
    const b=document.createElement('button');b.className='service';
    b.innerHTML='<div><strong>'+s[en]+'</strong><span>'+s[2]+' · '+s[3]+tr(' menit',' min')+'</span></div><b>'+money(s[4])+'</b>';
    b.onclick=()=>{chosen=i;refresh()};return b;
  }));
  el('day').replaceChildren(...dates.map((d,i)=>new Option(d[en],String(i))));
  el('day').value=String(day);const previous=hour;refresh();hour=previous;selectTime();
}
el('day').onchange=()=>{day=Number(el('day').value);refresh()};
el('language').onclick=()=>{en=1-en;render()};
el('action').onclick=()=>el('review').showModal();
el('close').onclick=()=>el('review').close();
render();
