/* Shared presentation-only card artwork. Custom uploads retain precedence. */
(()=>{
 'use strict';
 const root='./assets/card-icons/';
 const files={
  HUANSHUAI:'effects/huanshuai.png',FANSHUI:'effects/fanshui.png',FUHUO:'effects/fuhuo.png',YIZHI:'effects/yizhi.png',YIZHI_LEGACY:'effects/yizhi.png',SHIJIAN:'effects/shijian.png',DIANSHICHENGSHA:'effects/dianshichengzha.png',DIANSHICHENGZHA:'effects/dianshichengzha.png',YIHUAJEMU:'effects/yihuajiemu.png',SHENFA:'effects/shenfa.png',FANTAN:'effects/fantan.png',BUXIN:'effects/buxin.png',
  'AW-001':'awakening/wanjing.png','AW-002':'awakening/xunxiangmeiying.png','AW-003':'awakening/zhanji.png','AW-004':'awakening/shouhu.png','AW-005':'awakening/chenmo.png','AW-006':'awakening/lieyanchongsheng.png'
 };
 const names={'换帅':'HUANSHUAI','反水':'FANSHUI','复活':'FUHUO','遗志':'YIZHI','视奸':'SHIJIAN','点石成渣':'DIANSHICHENGSHA','移花接木':'YIHUAJEMU','神罚':'SHENFA','反弹':'FANTAN','不信':'BUXIN','万镜':'AW-001','寻香魅影':'AW-002','斩击':'AW-003','守护':'AW-004','沉默':'AW-005','烈焰重生':'AW-006'};
 const byCode=(code,name)=>{
  const key=String(code||'').trim().toUpperCase(),parts=String(name||'').trim().split(/[.．·]/).map(s=>s.trim());
  let file=files[key];if(!file){for(const part of parts){if(names[part]){file=files[names[part]];break}}}
  return file?root+file:'';
 };
 const defaultUrl=(item,code)=>byCode(code||item?.skill_code||item?.skillCode||item?.card_code||item?.cardCode||item?.code,item?.name||item?.cardName||item?.skillName);
 const customUrl=item=>{const raw=String(item?.image_url||item?.imageUrl||item?.cardImageUrl||item?.skillImageUrl||'').trim();if(!raw)return '';try{const u=new URL(raw,document.baseURI);return ['https:','http:'].includes(u.protocol)?u.href:''}catch{return ''}};
 const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const markup=(item,code)=>{const fallback=defaultUrl(item,code),src=customUrl(item)||fallback;return src?'<img class="acho-card-symbol" alt="" aria-hidden="true" decoding="async" src="'+esc(src)+'" data-card-symbol-fallback="'+esc(src!==fallback?fallback:'')+'">':''};
 document.addEventListener('error',e=>{const im=e.target;if(!(im instanceof HTMLImageElement)||!im.classList.contains('acho-card-symbol'))return;const fallback=im.dataset.cardSymbolFallback;if(fallback){delete im.dataset.cardSymbolFallback;im.src=fallback}else im.hidden=true},true);
 window.AchoCardIcons={defaultUrl,customUrl,markup,byCode};
})();
