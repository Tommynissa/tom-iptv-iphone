(function(){
'use strict';
var root=document.getElementById('root');
var player=new TVPlayer();
var STORE='moniptv:v1:';
function getStore(name,fallback){try{var x=JSON.parse(localStorage.getItem(STORE+name));return x===null?fallback:x;}catch(e){return fallback;}}
function setStore(name,value){try{localStorage.setItem(STORE+name,JSON.stringify(value));return true;}catch(e){console.warn('Stockage local indisponible');return false;}}
function e(v){return String(v===undefined||v===null?'':v).replace(/[&<>"']/g,function(x){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[x];});}
function uri(raw){try{var u=new URL(String(raw));return /^(https?:)$/.test(u.protocol)?e(u.href):'';}catch(_e){return '';}}
function txt(v){return e(v||'');}
function shortText(s,max){s=String(s||'');return s.length>max?s.slice(0,max-1)+'…':s;}
var state={view:'login',from:'home',catalog:{live:[],vod:[],series:[],categories:{live:[],vod:[],series:[]}},client:null,demo:false,loading:false,
  selected:null,liveGuide:false,guideOffset:0,quality:'all',category:'all',search:'',filter:'all',limit:90,accounts:loadAccounts(),activeAccount:null,viewing:[],preferences:{},accountEditor:null,showAccountForm:false,liveFormat:getStore('liveFormat','m3u8'),tmdbKey:getStore('tmdbKey',''),
  favorites:[],history:getStore('history',[]),watch:getStore('watch',{}),playing:null,detailCache:{},currentEpisode:null,replay:null,notices:[]};
var guideClockTimer=null,tileEpgObserver=null,tileEpgTimer=null,videoStartupTimer=null,videoRetryTimer=null,nextTimer=null,captionTimer=null,videoTimer=null,videoStatusTimer=null,watchTimer=null,toastTimer=null,previousFocus=null;
function id(item){return item&&item.id;}
function isFavorite(item){return state.favorites.indexOf(id(item))!==-1;}
function accountKey(account){
  return account&& (account.profileId||JSON.stringify([account.server,account.user]));
}
function profileStore(name){
  var key=accountKey(state.accounts[state.activeAccount]);
  return key?name+':'+key:null;
}
function readProfile(name,fallback){
  var key=profileStore(name);
  return key?getStore(key,fallback):fallback;
}
function saveProfile(name,value){
  var key=profileStore(name);
  return key?setStore(key,value):false;
}
function rememberView(){
  state.preferences[state.view]={category:state.category,sort:state.filter};
  saveProfile('preferences',state.preferences);
}
function navigate(where){
  clearPersonLookup();
  var prefs=state.preferences[where]||{};
  state.personSearchOrigin=null;state.searchRole='';
  state.replay=null;state.guideDay=0;state.guideStation=null;state.channelSearch='';
  state.liveGuide=false;state.guideOffset=0;state.liveFocusedChannel=null;
  if(where==='live')state.quality='all';
  state.view=where;state.category=where==='live'?'all':prefs.category||'all';state.search='';
  state.filter=prefs.sort||'all';state.limit=90;render();
  var scroller=document.getElementById('scroller');
  if(scroller)scroller.scrollTop=0;
  focusFirst();
}
function scrollContainerKey(node){
  var section=node.closest('section');
  var heading=section&&section.querySelector('h2');
  return node.className+(heading?':'+heading.textContent:'');
}
function navigationSnapshot(element){
  var scroller=document.getElementById('scroller');
  var selector=element&&root.contains(element)&&element.id?'#'+CSS.escape(element.id):'';
  if(!selector&&element&&root.contains(element)&&element.dataset.action){
    selector=Object.keys(element.dataset).map(function(key){
      var name=key.replace(/[A-Z]/g,function(letter){return '-'+letter.toLowerCase();});
      return '[data-'+name+'="'+CSS.escape(element.dataset[key])+'"]';
    }).join('');
  }
  return {scroll:scroller?scroller.scrollTop:0,selector:selector,
    guideChannel:element&&element.dataset&&element.dataset.action==='guideProgramme'?element.dataset.id:null,
    occurrence:selector?Array.from(root.querySelectorAll(selector)).indexOf(element):0,
    horizontal:Array.from(root.querySelectorAll('.rail-row,.library-categories,.season-tabs,.guide-viewport')).reduce(function(offsets,node){
      offsets[scrollContainerKey(node)]=[node.scrollLeft,node.scrollTop];return offsets;
    },{})};
}
function restoreNavigation(snapshot,focus){
  var scroller=document.getElementById('scroller');
  if(scroller)scroller.scrollTop=snapshot.scroll;
  root.querySelectorAll('.rail-row,.library-categories,.season-tabs,.guide-viewport').forEach(function(node){
    var offset=snapshot.horizontal[scrollContainerKey(node)];
    if(offset){node.scrollLeft=offset[0];node.scrollTop=offset[1];}
  });
  if(focus){
    var match=snapshot.selector?root.querySelectorAll(snapshot.selector)[Math.max(0,snapshot.occurrence)]:null;
    if(!match&&snapshot.guideChannel){
      var station=root.querySelector('.guide-station[data-id="'+CSS.escape(snapshot.guideChannel)+'"]');
      if(station){
        var viewport=station.closest('.guide-viewport');
        viewport.restoreProgramme={selector:snapshot.selector,station:station};
        match=station;
      }
    }
    if(match)match.focus({preventScroll:true});else focusFirst();
  }
}
function renderInPlace(element){
  var snapshot=navigationSnapshot(element||document.activeElement);
  render();restoreNavigation(snapshot,!state.playing);
}
function categoryName(thing,type){var category=(state.catalog.categories[type]||[]).find(function(x){return String(x.category_id)===String(thing.categoryId);});return category?category.category_name:'';}
function img(item,fallback){var url=uri(item.image);return '<div class="poster '+(url?'':'no-image')+'">'+(url?'<img '+(item.type==='live'?'class="channel-logo" ':'')+'loading="lazy" src="'+url+'"'+(fallback?' data-image-fallback="'+fallback+'"':'')+' alt="">':'')+(item.type==='live'&&item.quality?'<span class="tag">'+txt(item.quality)+'</span>':'')+'</div>';}
function remainingTime(progress){
  return progress.duration>0?Math.max(1,Math.ceil((progress.duration-progress.position)/60000))+' min restantes':formatTime(progress.position);
}
function progressMeter(progress){
  if(!(progress.duration>0))return '';
  var percent=Math.min(100,Math.max(0,progress.position/progress.duration*100));
  return '<span class="resume-meter" aria-hidden="true"><span style="width:'+percent+'%"></span></span>';
}
function ratingLabel(value,fallback){
  var rating=Number(value);
  return Number.isFinite(rating)&&rating>0?'<span class="stars">★ '+rating.toFixed(1)+'/10</span>':txt(fallback);
}
function card(item,progress,credit){
  var live=item.type==='live';
  var viewing=progress&&typeof progress==='object';
  var resume=viewing&&!progress.complete;
  var listProgress=resume&&progress.listEntry;
  var remaining=viewing&&(progress.complete?'✓ Vu':progress.next?'Épisode suivant':remainingTime(progress));
  var subtitle=viewing?txt((progress.title?shortText(progress.title,36)+' · ':'')+remaining):
    live?txt(categoryName(item,'live')||'TV en direct'):
    (item.releaseDate?txt(item.releaseDate.slice(0,4))+' · ':'')+ratingLabel(item.rating,'Sans note');
  var artwork=viewing&&uri(progress.image)?Object.assign({},item,{image:progress.image}):item;
  var label=resume?'Reprendre '+item.name:item.name;
  if(listProgress&&progress.title)label+=' · '+progress.title;
  var progressClass=listProgress?' list-progress-card'+(progress.duration?'':' list-progress-no-meter'):'';
  return '<button class="rail-card'+(live?' channel-card':'')+progressClass+'" data-focusable data-action="'+(resume?'resume':'open')+'" data-id="'+e(item.id)+'"'+
    (resume&&progress.episode?' data-episode="'+e(progress.episode)+'"':'')+
    (resume&&progress.season?' data-season="'+e(progress.season)+'"':'')+' aria-label="'+e(label)+'">'+
    img(artwork,artwork!==item?uri(item.image):'')+(listProgress&&progress.episodeLabel?'<span class="episode-number">'+txt(progress.episodeLabel)+'</span>':'')+
    '<div class="tile-caption"><strong>'+txt(item.name)+'</strong>'+
    (listProgress?(progress.title?'<span class="progress-episode-title">'+txt(progress.title)+'</span>':'')+
      '<span class="progress-time">'+txt(remaining)+'</span>':'<span>'+subtitle+'</span>')+
    (typeof credit==='string'?'<span class="search-credit">'+txt(credit)+'</span>':'')+
    (live?'<span class="tile-programme" data-tile-programme hidden></span>':'')+'</div>'+
    (resume?progressMeter(progress):'')+
    '</button>';
}
function rail(title,items,empty,max){return '<section class="rail"><div class="rail-head"><h2>'+txt(title)+'</h2><small>↔ Parcourir</small></div>'+(items.length?'<div class="rail-row">'+items.slice(0,max||14).map(card).join('')+'</div>':'<div class="empty">'+txt(empty||'Aucun contenu disponible pour le moment.')+'</div>')+'</section>';}
function brand(inMenu){return '<div class="brand"><img class="brand-logo" src="assets/'+(inMenu?'menu-logo.png':'logo.png')+'" alt="TOM IPTV"></div>';}
function header(){var labels=[['home','Accueil'],['live','Live'],['vod','Films'],['series','Séries'],['replay','Replay'],['favorites','Ma liste']];return '<header class="topbar">'+brand(true)+'<nav class="topnav">'+labels.map(function(pair){return '<button data-focusable data-action="nav" data-view="'+pair[0]+'" class="nav-btn '+((state.view===pair[0]||state.view==='detail'&&state.from===pair[0])?'active':'')+'">'+pair[1]+'</button>';}).join('')+'</nav><div class="header-tools"><button data-focusable data-action="nav" data-view="search" class="icon-btn" aria-label="Rechercher">⌕</button><button data-focusable data-action="nav" data-view="settings" class="icon-btn" aria-label="Réglages">⚙</button></div></header>';}
function stopTileProgrammes(){
  clearInterval(tileEpgTimer);
  if(tileEpgObserver){tileEpgObserver.disconnect();tileEpgObserver=null;}
}
function updateHeaderClearance(){
  var scroller=document.getElementById('scroller');
  if(scroller)scroller.style.setProperty('--header-clearance',(scroller.firstElementChild.offsetHeight+12)+'px');
}
window.addEventListener('resize',updateHeaderClearance);
function shell(body){
  stopTileProgrammes();clearInterval(guideClockTimer);
  root.innerHTML='<div class="app-shell" id="scroller">'+header()+'<div class="page">'+body+'</div></div>';
  updateHeaderClearance();
  loadTileProgrammes();
}
async function setTileArtwork(tile,program,client){
  var card=tile.closest('button');
  var poster=card.querySelector('.poster');
  var current=poster.querySelector('.tile-programme-art');
  var title=program?program.title:'';
  var apiKey=state.tmdbKey;
  if(current&&(!title||!apiKey||current.dataset.title!==title)){
    current.remove();
    poster.classList.remove('has-programme-art');
  }
  if(!title||!apiKey||poster.querySelector('.tile-programme-art'))return;
  var url=await TMDB.programmeArtwork(title,apiKey);
  if(!url||!tile.isConnected||state.client!==client||state.tmdbKey!==apiKey||tile.title!==title)return;
  var artwork=new Image();
  artwork.className='tile-programme-art';
  artwork.dataset.title=title;
  artwork.alt='';
  artwork.onload=function(){
    if(tile.isConnected&&state.client===client&&state.tmdbKey===apiKey&&tile.title===title&&!poster.querySelector('.tile-programme-art')){
      poster.appendChild(artwork);
      poster.classList.add('has-programme-art');
    }
  };
  artwork.src=url;
}
function loadTileProgrammes(){
  var client=state.client;
  var nodes=Array.from(root.querySelectorAll('[data-tile-programme]'));
  if(!client||state.demo||!nodes.length)return;
  var channels=new Map(state.catalog.live.map(function(channel){return [channel.id,channel];}));
  var waiting=[];
  var queued=new Set();
  var visible=new Set();
  var workers=0;
  async function work(){
    workers++;
    try{
      while(waiting.length&&state.client===client){
        var tile=waiting.shift();
        if(!tile.isConnected){queued.delete(tile);continue;}
        var channel=channels.get(tile.closest('[data-id]').dataset.id);
        if(!channel){queued.delete(tile);continue;}
        var list=await client.programmes(channel);
        if(!tile.isConnected||state.client!==client){queued.delete(tile);continue;}
        var program=EPG.nowNext(list,Date.now()).current;
        tile.textContent=program?'En cours · '+program.title:'';
        tile.hidden=!program;
        tile.title=program?program.title:'';
        tile.closest('button').setAttribute('aria-label',channel.name+(program?' · En cours : '+program.title:''));
        await setTileArtwork(tile,program,client);
        queued.delete(tile);
      }
    }finally{workers--;}
  }
  function enqueue(tiles){
    tiles.forEach(function(tile){
      if(queued.has(tile))return;
      queued.add(tile);waiting.push(tile);
    });
    while(waiting.length&&workers<3&&state.client===client)work();
  }
  if(typeof IntersectionObserver!=='function'){enqueue(nodes.slice(0,12));return;}
  tileEpgObserver=new IntersectionObserver(function(entries){
    var appearing=[];
    entries.forEach(function(entry){
      var tile=entry.target.querySelector('[data-tile-programme]');
      if(entry.isIntersecting){visible.add(tile);appearing.push(tile);}
      else visible.delete(tile);
    });
    enqueue(appearing);
  },{root:document.getElementById('scroller'),rootMargin:'80px'});
  nodes.forEach(function(node){tileEpgObserver.observe(node.closest('button'));});
  tileEpgTimer=setInterval(function(){enqueue(visible);},60000);
}
function hero(item,heading,wide){
  if(!item)return '<section class="hero"><div class="hero-copy"><div class="eyebrow">VOTRE ESPACE TV</div><h1>Bienvenue sur <span style="color:#479dff">TOM IPTV</span></h1><p>Vos films, vos séries et vos chaînes préférées au même endroit.</p><div class="actions"><button class="button primary" data-focusable data-action="nav" data-view="live">Voir le direct ▶</button></div></div><div class="hero-glow">TV</div></section>';
  var backdrop=uri(item.backdrop);
  var poster=!backdrop&&(heading||wide)?uri(item.image):'';
  var art=backdrop||poster;
  return '<section class="hero '+(wide?'hero-wide ':'')+(art?'has-photo':'')+'" data-feature-id="'+e(item.id)+'">'+
    (art?'<img class="hero-art'+(poster?' hero-art-poster':'')+'" src="'+art+'" alt="">':'')+'<div class="hero-copy"><div class="eyebrow">'+txt(heading||('À découvrir · '+(item.type==='vod'?'Film':'Série')))+'</div><h1>'+txt(item.name)+'</h1><div class="meta">'+(item.releaseDate?txt(item.releaseDate.slice(0,4)):'')+' '+ratingLabel(item.rating)+'<span>'+txt(item.genre)+'</span></div><p>'+txt(shortText(item.plot||'Découvrez ce contenu dans votre catalogue.',185))+'</p><div class="actions"><button class="button primary" data-focusable data-action="open" data-id="'+e(item.id)+'">▶ Découvrir</button><button class="button quiet" data-focusable data-action="favorite" data-id="'+e(item.id)+'">'+(isFavorite(item)?'♥ Dans Ma liste':'<span class="stars" aria-hidden="true">☆</span> Ma liste')+'</button></div></div></section>';
}
function sortedItems(type,method){return Catalog.sorted(state.catalog[type],method);}
function liveRecent(){return state.history.map(function(o){return state.catalog.live.find(function(x){return x.id===o;});}).filter(Boolean);}
function liveMost(){return state.catalog.live.filter(function(x){return Number(state.watch[x.id])>0;}).sort(function(a,b){return Number(state.watch[b.id])-Number(state.watch[a.id]);});}
function replayItem(channel,programme){
  return {id:'replay:'+channel.streamId+':'+programme.start,type:'replay',channelId:channel.id,
    streamId:channel.streamId,name:programme.title+' · '+channel.name,image:channel.image,programme:programme};
}
function replayProgressItem(record,channel){
  if(!record.replay||!channel||!channel.archive)return null;
  var windowMs=(channel.archiveDays||1)*86400000;
  return record.replay.start>=Date.now()-windowMs?replayItem(channel,record.replay):null;
}
function resumeRail(){
  var byId=new Map(state.catalog.vod.concat(state.catalog.series).map(function(item){return [item.id,item];}));
  var channels=new Map(state.catalog.live.map(function(channel){return [channel.id,channel];}));
  var recordsByItem=viewingRecordsByItem();
  var hidden=new Set(state.preferences.hiddenResume||[]);
  var visited=new Set(),pending=[],cards=[];
  for(var record of state.viewing){
    if(hidden.has(record.item))continue;
    var item=byId.get(record.item)||replayProgressItem(record,channels.get(record.replay&&record.replay.channelId));
    if(!item||visited.has(item.id))continue;
    visited.add(item.id);
    var progress=record.complete?null:record;
    if(item.type==='series'){
      if(!Viewing.episodes(item).length&&!listEpisodeRequests.has(item))pending.push(item);
      progress=seriesListProgress(item,record,recordsByItem.get(item.id));
      if(progress)progress=Object.assign({listEntry:true},progress);
    }
    if(progress)cards.push(card(item,progress));
    if(cards.length>=14)break;
  }
  loadListEpisodes(pending);
  if(!cards.length)return '';
  return '<section class="rail" aria-label="Reprendre la lecture"><div class="rail-head"><h2>Reprendre la lecture</h2><small>Appui long sur OK · Options</small></div><div class="rail-row">'+
    cards.join('')+'</div></section>';
}
function home(){
  var films=sortedItems('vod','date'),series=sortedItems('series','date');
  var recentFilm=addedItems(state.catalog.vod)[0];
  var recentSeries=addedItems(state.catalog.series)[0];
  var film=recentFilm||films[0]||state.catalog.vod[0];
  var show=recentSeries||series[0]||state.catalog.series[0];
  var filmBanner=film?hero(film,recentFilm?'Dernier film ajouté':films.length?'Sortie récente · Film':'À découvrir · Film'):'';
  var seriesBanner=show?hero(show,recentSeries?'Dernière série ajoutée':series.length?'Sortie récente · Série':'À découvrir · Série'):'';
  var featured=filmBanner||seriesBanner?'<div class="library-featured">'+filmBanner+seriesBanner+'</div>':hero(null);
  shell(featured+resumeRail()+rail('Nouveautés · Films',films,'Aucune date de sortie renseignée. Les dates seront enrichies via Xtream ou TMDB.')+
    rail('Nouveautés · Séries',series,'Aucune date de sortie renseignée. Les dates seront enrichies via Xtream ou TMDB.')+
    rail('Films les mieux notés',sortedItems('vod','rated'),'Aucune note disponible.')+
    rail('Séries les mieux notées',sortedItems('series','rated'),'Aucune note disponible.')+
    rail('Chaînes les plus regardées',liveMost(),'Le classement apparaîtra après avoir regardé des chaînes.')+
    rail('Dernières chaînes regardées',liveRecent(),'Vos dernières chaînes apparaîtront ici après lecture.'));
}
function categories(type){return state.catalog.categories[type]||[];}
function typeItems(type){var arr=state.catalog[type]||[];
  if(state.category!=='all')arr=arr.filter(function(x){return String(x.categoryId)===String(state.category);});
  if(state.search)arr=arr.filter(function(x){return x.name.toLocaleLowerCase('fr').indexOf(state.search.toLocaleLowerCase('fr'))>=0;});
  return arr;
}
function categoryButtons(type,label,groups){
  return [{category_id:'all',category_name:label}].concat(groups||categories(type)).map(function(cat){
    var selected=state.category===String(cat.category_id);
    return '<button data-focusable data-action="category" data-category="'+e(cat.category_id)+'" class="category '+(selected?'active':'')+'" aria-pressed="'+selected+'">'+txt(cat.category_name)+'</button>';
  }).join('');
}
function addedItems(items){
  return items.filter(function(item){return Catalog.dateValue(item.addedDate);}).sort(function(a,b){
    return Catalog.dateValue(b.addedDate)-Catalog.dateValue(a.addedDate);
  });
}
function filterButtons(action,options,selected){
  selected=selected||state.filter;
  return '<div class="filter-buttons">'+options.map(function(option){
    return '<button class="nav-btn '+(selected===option[0]?'active':'')+'" data-focusable data-action="'+action+'" data-filter="'+option[0]+'" aria-pressed="'+
      (selected===option[0])+'">'+option[1]+'</button>';
  }).join('')+'</div>';
}
function libraryGrid(items){
  if(!items.length)return '<div class="empty">Aucun contenu trouvé.</div>';
  return '<div class="listing">'+items.slice(0,state.limit).map(card).join('')+'</div>'+
    (items.length>state.limit?'<div class="actions"><button class="button primary" data-focusable data-action="more">Afficher plus de contenus</button></div>':'');
}
function library(type){
  var typeName=type==='vod'?'Films':'Séries', items=typeItems(type);
  var selectedCategory=categories(type).find(function(category){return String(category.category_id)===state.category;});
  var start='<div class="library-layout"><aside class="live-side library-side" aria-label="Catégories"><div class="side-title">CATÉGORIES</div><div class="library-categories">'+
    categoryButtons(type,type==='vod'?'Tous les films':'Toutes les séries')+'</div></aside><div class="library-content"><div class="section-head"><h2>'+typeName+
    (selectedCategory?' <span class="category-heading">/ '+txt(selectedCategory.category_name)+'</span>':'')+
    '</h2><span class="count">'+items.length+' contenus</span></div>';
  var released=Catalog.sorted(items,'date');
  if(state.category!=='all'){
    var undated=items.filter(function(item){return Catalog.dateValue(item.releaseDate)<=0;});
    shell(start+(items.length?catalogFeature('',true):'')+
      '<div class="category-contents">'+libraryGrid(released.concat(undated))+'</div></div></div>');
    var firstCard=root.querySelector('.category-contents .rail-card');
    if(firstCard)showCatalogBanner(firstCard,true);
    return;
  }
  var rated=Catalog.sorted(items,'rated');
  var added=addedItems(items);
  var ordered=items;
  if(state.filter==='added')ordered=added.concat(items.filter(function(item){return !Catalog.dateValue(item.addedDate);}));
  if(state.filter==='rating')ordered=items.slice().sort(function(a,b){return b.rating-a.rating||a.name.localeCompare(b.name,'fr');});
  if(state.filter==='az'){
    var order=new Intl.Collator('fr',{sensitivity:'base',numeric:true});
    ordered=items.slice().sort(function(a,b){return order.compare(a.name,b.name);});
  }
  var recent=added[0]||released[0]||(type==='vod'?items[0]:null);
  var lead=recent?hero(recent,added.length?'Dernier ajout':released.length?'Sortie récente':null):'';
  var now=new Date();
  var monthStart=new Date(now.getFullYear(),now.getMonth(),1).getTime();
  var monthlyRated=rated.filter(function(item){
    var addedDate=Catalog.dateValue(item.addedDate);
    return addedDate>=monthStart&&addedDate<=now.getTime();
  });
  var monthlyPick=monthlyRated.find(function(item){
    return !recent||(item.id!==recent.id&&item.name.toLocaleLowerCase('fr')!==recent.name.toLocaleLowerCase('fr'));
  });
  var emptyRanking=monthlyRated.length?'Aucun autre titre noté parmi les ajouts de ce mois.':
    (type==='vod'?'Aucun film noté':'Aucune série notée')+' parmi les ajouts de ce mois.';
  var top=monthlyPick?hero(monthlyPick,'Le mieux noté du mois'):
    '<section class="hero"><div class="hero-copy"><div class="eyebrow">Le mieux noté du mois</div><p>'+emptyRanking+'</p></div></section>';
  var recentRail=rail(added.length?'Derniers ajouts':'Sorties récentes',added.length?added:released,'Aucune date disponible.');
  var featured=catalogFeature(lead+top,false)+recentRail;
  shell(start+featured+rail('Les mieux notés',rated,'Notes indisponibles.')+
    '<section class="rail"><div class="rail-head"><h2>Tout le catalogue</h2></div>'+
    filterButtons('sort',[['all','Ordre du catalogue'],['added','Derniers ajouts'],['rating','Mieux notés'],['az','A–Z']])+
    libraryGrid(ordered)+'</section></div></div>');
  if(type==='vod'&&state.client){
    [recent,monthlyPick].forEach(function(item){
      if(item&&!item.backdrop)loadPanorama(item,state.client);
    });
  }
}
function catalogFeature(banners,isCategory){
  return '<div class="catalog-feature-anchor"></div><div class="library-featured catalog-feature'+
    (isCategory?' catalog-feature-category':'')+'">'+banners+
    '<section id="catalogFocusBanner" class="hero catalog-focus-banner" aria-label="Titre sélectionné" hidden></section></div>';
}
async function loadPanorama(item,client){
  try{
    var response=await client.details(item);
    var backdrop=Catalog.film({info:response.info||response}).backdrop;
    if(!uri(backdrop)||state.client!==client)return;
    item.backdrop=backdrop;
    root.querySelectorAll('.library-featured [data-feature-id="'+CSS.escape(item.id)+'"]').forEach(function(banner){
      var artwork=banner.querySelector('.hero-art')||document.createElement('img');
      artwork.className='hero-art';artwork.alt='';artwork.src=backdrop;
      if(!artwork.parentNode)banner.prepend(artwork);
      banner.classList.add('has-photo');
    });
  }catch(_e){}
}
function qualityMessage(){if(state.quality==='all')return 'Meilleure qualité disponible';if(state.quality==='premium')return '4K et FHD uniquement';if(state.quality==='sd')return 'Chaînes en qualité standard';return 'Chaînes HD ou qualité non renseignée';}
function matchesChannelSearch(channel){
  return channel.name.toLocaleLowerCase('fr').indexOf((state.channelSearch||'').toLocaleLowerCase('fr'))>=0;
}
function channelSearchForm(){
  return '<form class="actions channel-search" id="channelSearch"><input data-focusable id="channelSearchField" class="searchbox" aria-label="Rechercher une chaîne" placeholder="Rechercher une chaîne…" value="'+e(state.channelSearch||'')+'">'+
    '<button class="button primary" data-focusable data-action="channelSearch">Rechercher</button>'+
    (state.channelSearch?'<button class="button quiet" data-focusable data-action="clearChannelSearch">Effacer</button>':'')+'</form>';
}
function liveChannels(){return Catalog.distinctQuality(typeItems('live'),state.quality,true);}
function programmeCell(program){
  if(!program)return '<span class="muted">Non renseigné</span>';
  var clock=new Intl.DateTimeFormat('fr-FR',{hour:'2-digit',minute:'2-digit'});
  return '<strong>'+txt(program.title)+'</strong><small>'+clock.format(program.start)+' – '+clock.format(program.end)+'</small>';
}
function fillProgrammes(node,channel){
  if(!node)return Promise.resolve();
  var client=state.client;
  var selected=channel.id;
  node.dataset.epgChannel=selected;
  var request=client&&!state.demo?client.programmes(channel):Promise.resolve([]);
  return request.then(function(entries){
    if(!node.isConnected||state.client!==client||node.dataset.epgChannel!==selected)return;
    var schedule=EPG.nowNext(entries,Date.now());
    node.innerHTML='<div><span class="epg-label">Maintenant</span>'+programmeCell(schedule.current)+'</div>'+
      '<div><span class="epg-label">Ensuite</span>'+programmeCell(schedule.next)+'</div>';
  });
}
var guideClock=new Intl.DateTimeFormat('fr-FR',{hour:'2-digit',minute:'2-digit'});
function guideRows(items){
  var page=items.slice(state.guideOffset,state.guideOffset+12);
  var date=new Date();
  date.setHours(0,0,0,0);
  date.setDate(date.getDate()+state.guideDay);
  var nextDate=new Date(date);
  nextDate.setDate(date.getDate()+1);
  var start=date.getTime(),duration=nextDate.getTime()-start;
  var archiveLimit=items.reduce(function(max,channel){return channel.archive?Math.max(max,channel.archiveDays||1):max;},0);
  var label=new Intl.DateTimeFormat('fr-FR',{weekday:'long',day:'numeric',month:'long'}).format(date);
  var ticks=Array.from({length:12},function(_value,index){
    return '<span>'+guideClock.format(start+index*duration/12)+'</span>';
  }).join('');
  return '<div class="actions guide-days"><button class="button" data-focusable data-action="guideDay" data-day="'+(state.guideDay-1)+'"'+
    (state.guideDay<=-archiveLimit?' disabled':'')+'>Jour précédent</button><strong>'+txt(label)+'</strong>'+
    '<button class="button" data-focusable data-action="guideDay" data-day="'+(state.guideDay+1)+'"'+(state.guideDay===0?' disabled':'')+'>Jour suivant</button>'+
    '<button class="button quiet" data-focusable data-action="guideDay" data-day="0"'+(state.guideDay===0?' disabled':'')+'>Aujourd’hui</button>'+
    '<button class="button" data-focusable data-action="guideNow">Maintenant</button></div>'+
    '<div class="guide-viewport" role="region" aria-label="Grille des programmes de la journée" data-guide-start="'+start+'" data-guide-duration="'+duration+'"><div class="guide-grid">'+
    '<div class="guide-header"><div class="guide-station">Chaînes</div><div class="guide-times">'+ticks+'</div></div>'+
    page.map(function(channel){
      var logo=uri(channel.image);
      return '<div class="guide-row" data-id="'+e(channel.id)+'"><button class="category guide-station" data-focusable data-action="open" data-id="'+e(channel.id)+'">'+
        (logo?'<img src="'+logo+'" alt="" loading="lazy">':'')+'<span>'+txt(channel.name)+'</span></button>'+
        '<div class="guide-lane" data-guide-channel="'+e(channel.id)+'"><span class="guide-empty">Chargement des programmes…</span></div></div>';
    }).join('')+'</div></div><div class="actions guide-pagination">'+
    (state.guideOffset?'<button class="button" data-focusable data-action="guidePage" data-step="-1">Chaînes précédentes</button>':'')+
    (state.guideOffset+12<items.length?'<button class="button" data-focusable data-action="guidePage" data-step="1">Chaînes suivantes</button>':'')+'</div>';
}
function printGuideLane(node,channel,entries,start,duration){
  var end=start+duration;
  var programs=entries.filter(function(program){return program.end>start&&program.start<end;});
  node.innerHTML=programs.length?programs.map(function(program,index){
    var left=Math.max(start,program.start);
    var next=programs[index+1];
    var right=Math.min(end,program.end,next?next.start:end);
    if(right<=left)return '';
    return '<button class="guide-programme" data-focusable data-action="guideProgramme" data-id="'+e(channel.id)+'" data-start="'+program.start+'" data-end="'+program.end+'"'+
      ' data-description="'+e(program.description||'')+'"'+
      (program.archiveStart?' data-archive-start="'+e(program.archiveStart)+'"':'')+
      ' style="left:'+((left-start)/duration*100)+'%;width:'+((right-left)/duration*100)+'%"'+
      ' aria-label="'+e(program.title+' · '+guideClock.format(program.start)+' – '+guideClock.format(program.end))+'">'+
      '<strong>'+txt(program.title)+'</strong><small>'+guideClock.format(program.start)+' – '+guideClock.format(program.end)+'</small>'+
      '<span class="guide-status"></span></button>';
  }).join(''):'<span class="guide-empty">Programme non renseigné</span>';
}
function guideSelection(element){
  return {title:element.querySelector('strong').textContent,description:element.dataset.description,
    start:Number(element.dataset.start),end:Number(element.dataset.end),archiveStart:element.dataset.archiveStart};
}
function guideProgrammeStatus(start,end,archiveStart,now){
  if(now<start)return 'upcoming';
  if(now<end)return 'live';
  return archiveStart?'replay':'ended';
}
var guideStatusLabels={live:'En cours',upcoming:'À venir',ended:'Terminé',replay:'Replay'};
function scrollGuideToNow(viewport){
  if(!viewport)return;
  var lane=viewport.querySelector('.guide-lane');
  if(!lane)return;
  var elapsed=Date.now()-Number(viewport.dataset.guideStart);
  var duration=Number(viewport.dataset.guideDuration);
  viewport.scrollLeft=Math.max(0,elapsed/duration*lane.clientWidth-120);
}
function updateGuideClock(viewport){
  var now=Date.now();
  var start=Number(viewport.dataset.guideStart);
  var percent=(now-start)/Number(viewport.dataset.guideDuration)*100;
  viewport.style.setProperty('--guide-now',Math.max(0,Math.min(100,percent))+'%');
  viewport.classList.toggle('guide-show-now',percent>=0&&percent<100);
  viewport.querySelectorAll('.guide-programme').forEach(function(button){
    var status=guideProgrammeStatus(Number(button.dataset.start),Number(button.dataset.end),button.dataset.archiveStart,now);
    var current=status==='live';
    var badge=button.querySelector('.guide-status');
    badge.className='guide-status guide-status-'+status;
    if(badge.textContent!==guideStatusLabels[status])badge.textContent=guideStatusLabels[status];
    button.classList.toggle('guide-on-air',current);
    if(current)button.setAttribute('aria-current','time');else button.removeAttribute('aria-current');
  });
}
function loadGuidePage(items){
  var viewport=root.querySelector('.guide-viewport');
  var start=Number(viewport.dataset.guideStart);
  var duration=Number(viewport.dataset.guideDuration);
  var day=state.guideDay;
  var nodes=Array.from(viewport.querySelectorAll('[data-guide-channel]'));
  var channels=items.slice(state.guideOffset,state.guideOffset+12);
  var client=state.client;
  var index=0;
  updateGuideClock(viewport);
  guideClockTimer=setInterval(function(){
    if(day===0&&Date.now()>=start+duration&&!state.playing&&document.getElementById('overlay').hidden){renderInPlace();return;}
    updateGuideClock(viewport);
  },60000);
  [0,1,2].forEach(async function(){
    while(index<nodes.length){
      var i=index++;
      if(!nodes[i].isConnected)return;
      var channel=channels[i];
      var entries=client&&day===0?await client.programmes(channel):[];
      if(client&&channel.archive){
        var archives=await client.replayProgrammes(channel).catch(function(){return [];});
        var archivedStarts=new Set(archives.map(function(programme){return programme.start;}));
        entries=entries.filter(function(programme){return !archivedStarts.has(programme.start);}).concat(archives)
          .sort(function(a,b){return a.start-b.start;});
      }
      if(!nodes[i].isConnected||state.client!==client)return;
      printGuideLane(nodes[i],channel,entries,start,duration);
      var pending=viewport.restoreProgramme;
      if(pending&&document.activeElement===pending.station){
        var restored=nodes[i].querySelector(pending.selector);
        if(restored){restored.focus({preventScroll:true});viewport.restoreProgramme=null;}
      }
      updateGuideClock(viewport);
    }
  });
}
function liveGuideBanner(){
  return '<span class="live-guide-copy"><span class="live-guide-icon" aria-hidden="true"></span><strong>Guide TV</strong>'+
    '<span class="live-guide-description">Les programmes en cours et à venir</span><span class="live-guide-cta">Ouvrir le guide <span aria-hidden="true">→</span></span></span>'+
    '<span class="live-guide-art" aria-hidden="true"><span class="live-guide-times"><span>20 h</span><span>20 h 30</span><span>21 h</span></span>'+
    '<span class="live-guide-marker"><span>20 h 20</span></span>'+
    '<span class="live-guide-line"><b>Info</b><span>Le journal</span><span>Grand reportage</span></span>'+
    '<span class="live-guide-line"><b>Sport</b><span>Avant-match</span><span>Le match</span></span>'+
    '<span class="live-guide-line"><b>Ciné</b><span>Horizon bleu</span><span>Ciné-club</span></span></span>';
}
function live(){
  var items=liveChannels();
  if(state.guideOffset>=items.length)state.guideOffset=0;
  var content=items.length?(state.liveGuide?guideRows(items):
    '<div class="live-grid">'+items.slice(0,state.limit).map(card).join('')+'</div>'+
    (items.length>state.limit?'<div class="actions"><button class="button primary" data-focusable data-action="more">Afficher plus de chaînes</button></div>':'')):
    '<div class="empty">Aucune chaîne de cette qualité dans la catégorie.</div>';
  shell('<div class="section-head"><h2>TV en direct</h2><span class="pill-label">'+qualityMessage()+'</span></div><div class="live-layout"><aside class="live-side live-channel-sidebar" aria-label="Catégories et qualité"><div class="side-title">CATÉGORIES</div><div class="library-categories">'+categoryButtons('live','Toutes les chaînes')+'</div><div class="side-divider"></div><div class="side-title">QUALITÉ D’AFFICHAGE</div><button data-focusable data-action="quality" data-quality="all" class="category '+(state.quality==='all'?'active':'')+'">Meilleure qualité</button><button data-focusable data-action="quality" data-quality="premium" class="category '+(state.quality==='premium'?'active':'')+'">✦ FHD & 4K</button><button data-focusable data-action="quality" data-quality="sd" class="category subtle-link '+(state.quality==='sd'?'active':'')+'">Chaînes SD</button><button data-focusable data-action="quality" data-quality="other" class="category subtle-link '+(state.quality==='other'?'active':'')+'">Autres flux (HD / inconnu)</button></aside><section class="live-content"><div class="live-panel-head"><h2>'+qualityMessage()+'</h2>'+
    '<span class="count">'+items.length+' chaînes</span></div><button class="button live-guide-entry '+(state.liveGuide?'primary':'live-guide-banner')+'" data-focusable data-action="toggleGuide" aria-pressed="'+state.liveGuide+'">'+
    (state.liveGuide?'Retour aux chaînes':liveGuideBanner())+'</button>'+content+'</section></div>');
  if(state.liveGuide&&items.length)loadGuidePage(items);
}
function replayPage(){
  var selection=state.replay;
  if(!selection){
    var archived=state.catalog.live.filter(function(channel){return channel.archive;});
    var categoryIds=new Set(archived.map(function(channel){return channel.categoryId;}));
    var groups=categories('live').filter(function(group){return categoryIds.has(String(group.category_id));});
    var channels=Catalog.distinctQuality(archived.filter(function(channel){
      return matchesChannelSearch(channel)&&(state.category==='all'||channel.categoryId===state.category);
    }),'all');
    var cards=channels.slice(0,state.limit).map(function(channel){
      return '<button class="rail-card channel-card" data-focusable data-action="replayChannel" data-id="'+e(channel.id)+'">'+
        img(channel)+'<span class="tile-caption"><strong>'+txt(channel.name)+'</strong></span></button>';
    }).join('');
    shell('<div class="section-head"><h2>Replay</h2><span class="count">'+channels.length+' chaînes</span></div>'+
      '<div class="live-layout"><aside class="live-side live-channel-sidebar" aria-label="Groupes de chaînes"><div class="side-title">CATÉGORIES</div><div class="library-categories">'+
      categoryButtons('live','Toutes les chaînes',groups)+'</div></aside><section class="live-content replay-channels">'+channelSearchForm()+
      (cards?'<div class="live-grid">'+cards+'</div>':'<div class="empty">Aucune chaîne avec replay disponible.</div>')+
      (channels.length>state.limit?'<div class="actions"><button class="button primary" data-focusable data-action="more">Afficher plus de chaînes</button></div>':'')+
      '</section></div>');
    return;
  }
  var dayFormat=new Intl.DateTimeFormat('fr-FR',{weekday:'long',day:'numeric',month:'long',year:'numeric'});
  var clock=new Intl.DateTimeFormat('fr-FR',{hour:'2-digit',minute:'2-digit'});
  var day=selection.day;
  var searching=!!selection.query;
  var dateList=day===null&&!searching;
  var programmes=dateList?[]:searching?selection.results:selection.days.get(day);
  var dateTime=new Intl.DateTimeFormat('fr-FR',{weekday:'short',day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'});
  var rows=dateList?Array.from(selection.days.keys()).map(function(date){
    return '<button class="button replay-programme" data-focusable data-action="replayDate" data-day="'+date+'">'+
      '<strong>'+txt(dayFormat.format(date))+'</strong><span>›</span></button>';
  }).join(''):programmes.map(function(programme,index){
    return '<button class="button replay-programme" data-focusable data-action="replayPlay" data-index="'+index+'">'+
      '<strong>'+txt(programme.title)+'</strong><span>'+txt((searching?dateTime:clock).format(programme.start))+'</span></button>';
  }).join('');
  var searchForm=day===null&&!selection.loading&&!selection.error&&selection.days.size?
    '<form class="actions channel-search" id="replaySearch"><input data-focusable id="replaySearchField" class="searchbox" aria-label="Rechercher une émission" placeholder="Rechercher une émission…" value="'+e(selection.query||'')+'">'+
    '<button class="button primary" data-focusable data-action="searchReplay">Rechercher</button>'+
    (searching?'<button class="button quiet" data-focusable data-action="clearReplaySearch">Effacer</button>':'')+'</form>':'';
  shell('<div class="section-head"><h2>Replay · '+txt(selection.channel.name)+'</h2></div>'+
    '<div class="actions"><button class="button quiet" data-focusable data-action="replayBack">'+
      (dateList?'Retour aux chaînes':'Retour aux dates')+'</button></div>'+searchForm+
    (selection.loading?'<div class="empty" role="status">Chargement des dates…</div>':
      selection.error?'<div class="empty">Impossible de charger les dates.</div><button class="button" data-focusable data-action="replayRetry">Réessayer</button>':
      rows?'<h3>'+(dateList?'Dates disponibles':searching?'Résultats de recherche':txt(dayFormat.format(day)))+'</h3><div class="replay-programmes">'+rows+'</div>':
      '<div class="empty">'+(searching?'Aucune émission ne correspond à cette recherche.':'Aucune émission disponible en replay.')+'</div>'));
}
async function openReplayChannel(channel,origin){
  var client=state.client;
  if(!client||!channel||!channel.archive)return;
  var selection={channel:channel,origin:origin,loading:true,days:new Map(),day:null};
  state.replay=selection;
  render();
  root.querySelector('[data-action="replayBack"]').focus();
  try{
    var programmes=await client.replayProgrammes(channel);
    programmes.forEach(function(programme){
      var date=new Date(programme.start);
      var day=date.setHours(0,0,0,0);
      if(!selection.days.has(day))selection.days.set(day,[]);
      selection.days.get(day).push(programme);
    });
    selection.days.forEach(function(entries){
      entries.sort(function(a,b){return a.start-b.start;});
    });
  }
  catch(_error){selection.error=true;}
  if(state.view!=='replay'||state.replay!==selection||state.client!==client)return;
  selection.loading=false;
  var onBack=document.activeElement.dataset.action==='replayBack';
  renderInPlace();
  var firstDate=root.querySelector('[data-action="replayDate"]');
  if(onBack&&firstDate)firstDate.focus();
}
function closeReplayChannel(){
  var selection=state.replay;
  if(selection.query){
    selection.query='';selection.results=[];
    render();
    document.getElementById('replaySearchField').focus();
    return;
  }
  if(selection.day!==null){
    selection.day=null;
    render();
    restoreNavigation(selection.dateOrigin,true);
    return;
  }
  var origin=selection.origin;
  state.replay=null;
  render();
  restoreNavigation(origin,true);
}
function quickChannels(){
  var item=state.playing;
  if(!item||item.type!=='live')return;
  var byId=new Map(state.catalog.live.map(function(channel){return [channel.id,channel];}));
  var favorites=state.favorites.map(function(id){return byId.get(id);}).filter(Boolean);
  var used=new Set(favorites.map(function(channel){return channel.id;}));
  var recent=liveRecent().filter(function(channel){return !used.has(channel.id);});
  function list(title,channels,empty){
    return '<section class="live-quick-list"><h3>'+title+'</h3>'+
      (channels.length?channels.slice(0,16).map(function(channel){
        return '<button class="category '+(channel.id===item.id?'active':'')+'" data-focusable data-action="quickChannel" data-id="'+e(channel.id)+'">'+txt(channel.name)+'</button>';
      }).join(''):'<p class="muted">'+empty+'</p>')+'</section>';
  }
  modal('Chaînes en direct','<div class="live-quick-current"><strong>'+txt(item.name)+'</strong>'+
    '<div id="live-quick-programmes" class="epg-pair">Chargement des programmes…</div>'+
    '<button class="button quiet" data-focusable data-action="quickFavorite" data-id="'+e(item.id)+'">'+
    (isFavorite(item)?'♥ Retirer des favoris':'<span class="stars" aria-hidden="true">☆</span> Ajouter aux favoris')+'</button></div>'+
    list('Chaînes favorites',favorites,'Aucune chaîne favorite.')+list('Chaînes récentes',recent,'Aucune autre chaîne récente.'));
  var overlay=document.getElementById('overlay');
  overlay.classList.add('live-quick-overlay');
  fillProgrammes(overlay.querySelector('#live-quick-programmes'),item);
}
function findItem(itemId){return ['live','vod','series'].reduce(function(found,key){return found||state.catalog[key].find(function(x){return x.id===itemId;});},null);}
function personButton(name,role,content,className){
  return '<button type="button" class="'+className+'" data-focusable data-action="searchPerson" data-person="'+e(name)+
    '" data-role="'+role+'" aria-label="'+e('Rechercher '+name)+'">'+content+'</button>';
}
function castSection(item){
  var people=item.castMembers&&item.castMembers.length?item.castMembers:
    String(item.cast||'').split(/[,;]+/).map(function(name){return {name:name.trim()};}).filter(function(person){return person.name;}).slice(0,6);
  if(!people.length)return '';
  return '<section class="cast-section" aria-labelledby="cast-title"><h2 id="cast-title">Acteurs principaux</h2><ul class="cast-grid">'+people.map(function(person){
    var photo=uri(person.portrait);
    var initials=person.name.split(/\s+/).slice(0,2).map(function(word){return Array.from(word)[0];}).join('');
    var portrait='<span class="cast-portrait" aria-hidden="true"><span>'+txt(initials)+'</span>'+
      (photo?'<img src="'+photo+'" alt="">':'')+'</span><strong>'+txt(person.name)+'</strong>'+
      (person.character?'<span class="cast-character">'+txt(person.character)+'</span>':'');
    return '<li>'+personButton(person.name,'actor',portrait,'cast-card button')+'</li>';
  }).join('')+'</ul></section>';
}
async function fillCastPortrait(portrait){
  if(state.demo||portrait.dataset.lookup)return;
  portrait.dataset.lookup='tvmaze';
  var url=await TVMaze.portrait(portrait.closest('.cast-card').dataset.person);
  if(!url||!portrait.isConnected||portrait.querySelector('img'))return;
  var image=new Image();
  image.alt='';
  image.dataset.source='tvmaze';
  image.src=url;
  portrait.appendChild(image);
}
function detailActions(item,episode){
  var series=item.type==='series';
  var itemId=e(item.id);
  var progress=Viewing.entry(state.viewing,item,episode);
  var resume=progress&&!progress.complete;
  var started=series&&state.viewing.some(function(record){return record.item===item.id;});
  var label=resume?'Reprendre':progress&&progress.complete?(series?'Revoir l’épisode':'Revoir le film'):
    series?(started?'Continuer':'Lire le premier épisode'):'Lire le film';
  var sub=episode?shortText(episode.title,50):'';
  if(resume)sub+=(sub?' · ':'')+remainingTime(progress);
  return '<div class="actions detail-actions">'+
    '<button class="button primary" data-focusable data-action="play" data-id="'+itemId+'">▶ '+label+
    (sub?'<small>'+txt(sub)+'</small>':'')+'</button>'+
    (resume&&!series?progressButton(item):'')+
    '<button class="button" data-focusable data-action="trailer" data-id="'+itemId+'">▷ Bande-annonce</button>'+
    '<button class="button quiet" data-focusable data-action="favorite" data-id="'+itemId+'">'+(isFavorite(item)?'♥ Dans Ma liste':'<span class="stars" aria-hidden="true">☆</span> Ajouter à Ma liste')+'</button></div>';
}
function progressButton(item){
  return '<button class="button quiet progress-options" data-focusable data-action="progressOptions" data-id="'+e(item.id)+'">Options de reprise</button>';
}
function episodeRow(episode,index){
  var data=episode.info||{};
  var photo=uri(data.movie_image||data.cover_big||episode.stream_icon);
  var duration=data.duration||episode.duration;
  var viewed=Viewing.entry(state.viewing,state.selected,episode);
  if(viewed&&viewed.complete)duration='✓ Vu'+(duration?' · '+duration:'');
  else if(viewed)duration='Reprendre · '+remainingTime(viewed);
  return '<button data-focusable class="episode episode-row '+(viewed&&viewed.complete?'episode-watched':'')+'" data-action="episode" data-episode="'+e(episode.id)+'">'+
    '<span class="episode-thumb">'+(photo?'<img src="'+photo+'" alt="" loading="lazy">':'')+'<span aria-hidden="true">▶</span></span>'+
    '<span class="episode-copy"><strong>'+txt(episode.episode_num||index+1)+'. '+txt(episode.title||'Épisode '+(index+1))+'</strong>'+
    (data.plot||episode.plot?'<span class="episode-plot">'+txt(data.plot||episode.plot)+'</span>':'')+'</span>'+
    (duration?'<span class="episode-duration">'+txt(duration)+(viewed&&!viewed.complete?progressMeter(viewed):'')+'</span>':'')+'</button>';
}
function similarTitles(item){
  var language=new Intl.Collator('fr',{sensitivity:'base'});
  function normalize(value){
    return String(value||'').toLocaleLowerCase('fr').normalize('NFD').replace(/[\u0300-\u036f]/g,'').trim();
  }
  function words(value){return String(value||'').split(/[,;|/&·]+/).map(normalize).filter(Boolean);}
  function actors(title){
    return new Set(words(title.cast).concat((title.castMembers||[]).map(function(person){return normalize(person.name);}).filter(Boolean)));
  }
  var genres=new Set(words(item.genre));
  var cast=actors(item);
  var results=[];
  state.catalog.vod.concat(state.catalog.series).forEach(function(candidate){
    if(candidate.id===item.id)return;
    var sameType=candidate.type===item.type;
    var genreScore=genres.size&&words(candidate.genre).filter(function(genre){return genres.has(genre);}).length;
    var castScore=cast.size&&Array.from(actors(candidate)).filter(function(name){return cast.has(name);}).length;
    var categoryMatch=sameType&&item.categoryId&&item.categoryId===candidate.categoryId;
    if(!(genreScore||castScore||categoryMatch))return;
    if(sameType&&(normalize(candidate.name)===normalize(item.name)||(item.tmdbId&&candidate.tmdbId===item.tmdbId)))return;
    results.push({
      item:candidate,score:genreScore*5+castScore*4+(categoryMatch?1:0)
    });
  });
  return results.sort(function(a,b){
    return b.score-a.score||b.item.rating-a.item.rating||language.compare(a.item.name,b.item.name);
  }).slice(0,12).map(function(result){return result.item;});
}
function detail(){
  var item=state.selected;
  if(!item){navigate('home');return;}
  var series=item.type==='series';
  var seasons=series&&item.episodes&&!Array.isArray(item.episodes)?Object.keys(item.episodes).sort(function(a,b){return Number(a)-Number(b);}):[];
  var continuation=series?Viewing.forSeries(state.viewing,item):null;
  var chosen=seasons.indexOf(state.activeSeason)>=0?state.activeSeason:(continuation?continuation.season:seasons[0]);
  if(seasons.length)state.activeSeason=chosen;
  var episodes=chosen&&Array.isArray(item.episodes[chosen])?item.episodes[chosen]:[];
  var preferred=series?Viewing.forSeries(state.viewing,item,chosen):null;
  var actions=detailActions(item,preferred&&preferred.episode);
  var panorama=uri(item.backdrop)||(!series?uri(item.image):'');
  var episodePanel=series?'<section class="season-panel" aria-label="Saisons et épisodes">'+(seasons.length?
    '<div class="season-tabs" aria-label="Choisir une saison">'+seasons.map(function(season){
      return '<button class="nav-btn '+(season===chosen?'active':'')+'" aria-pressed="'+(season===chosen)+'" data-focusable data-action="season" data-season="'+e(season)+'">'+
        (season==='0'?'Épisodes spéciaux':'Saison '+txt(season))+'</button>';
    }).join('')+'</div>'+(episodes.length?'<div class="episode-list">'+episodes.map(episodeRow).join('')+'</div>':'<div class="empty">Aucun épisode dans cette saison.</div>'):
    (state.detailLoading?'':'<div class="empty">Épisodes non renseignés par le fournisseur.</div>'))+'</section>':'';
  var related=similarTitles(item);
  shell('<article class="detail '+(series?'series-detail':'film-detail')+'">'+
    (panorama?'<img class="detail-panorama" src="'+panorama+'" alt="">':'')+
    '<button class="button quiet detail-back" data-focusable data-action="back">← Retour</button><div class="detail-hero">'+
    '<aside class="detail-side"><div class="detail-poster">'+img(item)+'</div>'+(series?actions:'')+'</aside>'+
    '<div class="detail-copy"><h1>'+txt(item.name)+'</h1><div class="meta"><span>'+txt(item.releaseDate&&item.releaseDate.slice(0,4)||'')+'</span>'+
    (seasons.length?'<span>'+seasons.length+' saison'+(seasons.length>1?'s':'')+'</span>':'')+
    ratingLabel(item.rating,'Note non disponible')+'<span>'+txt(item.genre)+'</span><span>'+txt(item.duration)+'</span></div>'+
    '<p>'+txt(item.plot||'Aucun résumé fourni par le catalogue.')+'</p>'+(series?'':actions)+castSection(item)+
    (item.director?'<div class="detail-key director-links"><b>Réalisation</b>'+item.director.split(/[,;|]/).map(function(name){
      name=name.trim();
      return name?personButton(name,'director',txt(name),'button quiet'):'';
    }).join('')+'</div>':'')+
    (state.detailLoading?'<div class="loading-text"><span class="spinner"></span>Chargement des informations…</div>':'')+
    episodePanel+'</div></div>'+(related.length?rail('À voir aussi',related,null,12):'')+'</article>');
  if(!state.detailLoading){
    root.querySelectorAll('.cast-portrait').forEach(function(portrait){
      if(!portrait.querySelector('img'))fillCastPortrait(portrait);
    });
  }
}
function normalizeSearch(value){
  return String(value||'').toLocaleLowerCase('fr').normalize('NFD').replace(/[̀-ͯ]/g,'')
    .replace(/[.'’–—-]+/g,' ').replace(/\s+/g,' ').trim();
}
function matchingCredit(item,term){
  if(item.type==='live')return '';
  var actors=String(item.cast||'').split(/[,;|]/).concat((item.castMembers||[]).map(function(actor){return actor.name;}));
  function matches(name){
    var normalized=normalizeSearch(name);
    return state.searchRole?normalized===term:normalized.indexOf(term)!==-1;
  }
  var director=String(item.director||'').split(/[,;|]/).find(matches);
  var actor=actors.find(matches);
  if(director&&state.searchRole!=='actor')return 'Réalisation · '+director.trim();
  return actor&&state.searchRole!=='director'?'Distribution · '+actor.trim():'';
}
var personLookup=null;
function clearPersonLookup(){
  if(personLookup&&personLookup.loading)personLookup.controller.abort();
  personLookup=null;
}
function searchPeople(){
  var name=state.search.trim();
  var role=state.searchRole;
  var key=state.tmdbKey;
  var term=normalizeSearch(name);
  if(!key||term.length<3)return;
  if(personLookup&&personLookup.term===term&&personLookup.role===role&&personLookup.key===key&&!personLookup.failed)return;
  clearPersonLookup();
  var lookup={term:term,role:role,key:key,loading:true,controller:new AbortController()};
  personLookup=lookup;
  var timer=setTimeout(function(){lookup.controller.abort();},8000);
  TMDB.personCredits(name,role,key,lookup.controller.signal).then(function(match){
    lookup.match=match;
  }).catch(function(){lookup.failed=true;}).then(function(){
    clearTimeout(timer);
    lookup.loading=false;
    if(personLookup===lookup&&state.view==='search'&&normalizeSearch(state.search)===term&&state.searchRole===role)renderInPlace();
  });
}
function search(){
  var groups=[['vod','Films'],['series','Séries'],['live','Chaînes']];
  var term=normalizeSearch(state.search);
  var content='';
  var count=0;
  var remaining=false;
  var lookup=personLookup&&personLookup.term===term&&personLookup.role===state.searchRole&&personLookup.key===state.tmdbKey?personLookup:null;
  if(term)groups.forEach(function(group){
    if((state.searchRole&&group[0]==='live')||(state.filter!=='all'&&state.filter!==group[0]))return;
    var titles=[],credits=[];
    state.catalog[group[0]].forEach(function(item){
      if(!state.searchRole&&normalizeSearch(item.name).indexOf(term)!==-1){titles.push({item:item});return;}
      var credit=matchingCredit(item,term)||(lookup&&lookup.match&&group[0]!=='live'?lookup.match(item):'');
      if(credit)credits.push({item:item,credit:credit});
    });
    var matches=titles.concat(credits);
    count+=matches.length;
    remaining=remaining||matches.length>state.limit;
    if(matches.length)content+='<section class="rail search-results" data-result-type="'+group[0]+'"><div class="rail-head"><h2>'+group[1]+'</h2><span class="count">'+matches.length+'</span></div><div class="listing">'+matches.slice(0,state.limit).map(function(match){
      return card(match.item,null,match.credit);
    }).join('')+'</div></section>';
  });
  shell('<section class="section-head"><h2>Recherche</h2><span class="count">'+count+' résultats</span></section>'+
    '<input data-focusable id="searchField" class="searchbox" placeholder="Titre, chaîne, acteur ou réalisateur…" value="'+e(state.search)+'" aria-label="Recherche">'+
    '<button class="button primary" data-focusable data-action="searchGo">Rechercher</button>'+
    (term?filterButtons('searchType',[['all','Tous'],['vod','Films'],['series','Séries']].concat(state.searchRole?[]:[['live','Chaînes']]))+
    (lookup&&lookup.loading?'<p class="muted" role="status">Recherche des crédits TMDB…</p>':'')+
    (lookup&&lookup.failed?'<p class="muted" role="status">Crédits TMDB indisponibles. Les résultats du catalogue restent accessibles.</p>':'')+
    (content||(lookup&&lookup.loading?'':'<div class="empty">Aucun résultat.</div>'))+
    (remaining?'<button class="button" data-focusable data-action="more">Afficher plus de résultats</button>':''):''));
}
function openPersonSearch(element){
  state.personSearchOrigin={
    item:state.selected,season:state.activeSeason,from:state.from,detailOrigin:state.detailOrigin,
    loading:state.detailLoading,detailRequest:state.detailRequest,previous:state.personSearchOrigin,
    navigation:navigationSnapshot(element)
  };
  state.view='search';state.search=element.dataset.person;state.searchRole=element.dataset.role;
  state.filter='all';state.limit=90;
  searchPeople();
  render();
  var first=root.querySelector('.search-results [data-focusable]')||document.getElementById('searchField');
  first.focus();
}
function backFromPersonSearch(){
  var origin=state.personSearchOrigin;
  state.personSearchOrigin=origin.previous;
  state.view='detail';state.selected=origin.item;state.activeSeason=origin.season;state.from=origin.from;
  state.detailOrigin=origin.detailOrigin;state.detailRequest=origin.detailRequest;
  state.detailLoading=origin.loading&&!state.detailCache[origin.item.id];
  render();
  restoreNavigation(origin.navigation,true);
}
var listEpisodeRequests=new WeakSet();
function loadListEpisodes(series){
  var client=state.client;
  if(!client||!series.length)return;
  series.forEach(function(item){listEpisodeRequests.add(item);});
  var index=0;
  var workers=[0,1,2].map(async function(){
    while(index<series.length&&state.client===client){
      var item=series[index++];
      try{
        var details=await client.details(item);
        if(state.client===client&&details.episodes&&!Viewing.episodes(item).length)item.episodes=details.episodes;
      }catch(_error){}
    }
  });
  Promise.all(workers).then(function(){
    if(state.client===client&&(state.view==='favorites'||state.view==='home')&&!state.playing)renderInPlace();
  });
}
function seriesListProgress(item,latest,records){
  var episodes=Viewing.episodes(item);
  if(!episodes.length)return records.find(function(record){return !record.complete;})||null;
  var watched=new Map(records.map(function(record){return [record.episode,record];}));
  var current=episodes.findIndex(function(entry){return String(entry.episode.id)===latest.episode;});
  var upcoming=current<0?episodes:episodes.slice(current).concat(episodes.slice(0,current));
  var next=upcoming.find(function(entry){
    var record=watched.get(String(entry.episode.id));
    return (entry.season!=='0'||latest.season==='0')&&(!record||!record.complete);
  });
  if(!next)return null;
  var episode=next.episode;
  var progress=watched.get(String(episode.id));
  var info=episode.info||{};
  var number=episode.episode_num||item.episodes[next.season].indexOf(episode)+1;
  return Object.assign({},progress,{
    episode:String(episode.id),season:next.season,next:!progress,
    episodeLabel:'S'+next.season+' · E'+number,
    title:episode.title||'Épisode '+number,
    image:info.movie_image||info.cover_big||episode.stream_icon
  });
}
function viewingRecordsByItem(){
  var groups=new Map();
  state.viewing.forEach(function(record){
    if(!groups.has(record.item))groups.set(record.item,[]);
    groups.get(record.item).push(record);
  });
  return groups;
}
function favorites(){
  var byId=new Map(state.catalog.vod.concat(state.catalog.series,state.catalog.live).map(function(item){return [item.id,item];}));
  var type=state.preferences.listType||'all';
  var sort=state.preferences.listSort||'recent';
  function matches(item){return item&&(type==='all'||item.type===type);}
  var inProgress=[];
  var pending=[];
  var hidden=new Set(state.preferences.hiddenResume||[]);
  viewingRecordsByItem().forEach(function(records,id){
    if(hidden.has(id))return;
    var item=byId.get(id);
    if(!matches(item))return;
    var latest=records[0];
    if(item.type==='series'&&!Viewing.episodes(item).length&&!listEpisodeRequests.has(item))pending.push(item);
    var progress=item.type==='series'?seriesListProgress(item,latest,records):latest.complete?null:latest;
    if(progress)inProgress.push({item:item,progress:Object.assign({listEntry:true},progress)});
  });
  var activeIds=new Set(inProgress.map(function(entry){return entry.item.id;}));
  var saved=state.favorites.map(function(id){return byId.get(id);}).filter(function(item){
    return matches(item)&&!activeIds.has(item.id);
  }).map(function(item){return {item:item};});
  if(sort==='az'){
    var collator=new Intl.Collator('fr',{sensitivity:'base',numeric:true});
    function compare(a,b){return collator.compare(a.item.name,b.item.name);}
    inProgress.sort(compare);
    saved.sort(compare);
  }
  function section(title,sectionClass,entries,empty){
    return '<section class="rail '+sectionClass+'"><div class="rail-head"><h2>'+title+'</h2>'+
      (sectionClass==='list-progress'&&entries.length?'<small>Appui long sur OK · Options</small>':'')+'</div>'+
      (entries.length?'<div class="listing">'+entries.slice(0,state.limit).map(function(entry){
        return card(entry.item,entry.progress);
      }).join('')+'</div>':'<div class="empty">'+txt(empty)+'</div>')+'</section>';
  }
  var legacy=state.activeAccount!==null&&getStore('favorites',[]).length>0;
  shell('<div class="section-head"><h2>Ma liste</h2><span class="count">'+(inProgress.length+saved.length)+' éléments</span></div>'+
    filterButtons('listType',[['all','Tous les types'],['vod','Films'],['series','Séries'],['live','Chaînes']],type)+
    filterButtons('listSort',[['recent','Récents'],['az','A–Z']],sort)+
    (legacy?'<button class="button quiet" data-focusable data-action="importFavorites">Importer les anciens favoris dans ce compte</button>':'')+
    section('En cours','list-progress',inProgress,'Aucune lecture en cours.')+
    section('À regarder','list-saved',saved,'Aucun titre enregistré à regarder.')+
    (Math.max(inProgress.length,saved.length)>state.limit?'<div class="actions"><button class="button" data-focusable data-action="more">Afficher plus</button></div>':''));
  loadListEpisodes(pending);
}
function settings(){shell('<div class="section-head"><h2>Réglages</h2></div><div class="settings-layout"><section class="settings-panel"><h2>Comptes Xtream</h2>'+accountList(true)+(state.accountEditor!==null?accountForm(state.accounts[state.accountEditor],true):'<button class="button primary" data-focusable data-action="accountAdd">Ajouter un compte</button>')+'</section><div class="settings-panel"><h2>Votre application</h2><p>Connexion : <b>'+(state.demo?'Mode démonstration':txt(state.client && state.client.server||'Non connectée'))+'</b></p><p>Ma liste, les dernières chaînes et la progression sont enregistrées par compte sur cet appareil.</p><p>Pour enrichir les fiches, vous pouvez saisir votre propre clé API TMDB. La clé est enregistrée localement, sans chiffrement. L’enrichissement dépend de la connexion au service TMDB et des données disponibles.</p><label for="liveFormat">Format des flux Live</label><br><select class="select" data-focusable id="liveFormat"><option value="m3u8" '+(state.liveFormat==='m3u8'?'selected':'')+'>HLS (.m3u8)</option><option value="ts" '+(state.liveFormat==='ts'?'selected':'')+'>MPEG-TS (.ts)</option></select><p class="form-help">Si les chaînes restent noires, essaie l’autre format puis relance la lecture.</p><br><label for="tmdbField">Clé API TMDB (facultatif)</label><br><input class="searchbox" data-focusable id="tmdbField" type="password" placeholder="Clé personnelle TMDB" value="'+e(state.tmdbKey)+'"><div class="autoplay-setting"><button data-focusable class="button quiet" data-action="autoplay" aria-pressed="'+(state.preferences.autoplay!==false)+'">Épisode suivant automatique · '+(state.preferences.autoplay!==false?'Activé':'Désactivé')+'</button></div><div class="setting-actions"><button class="button primary" data-focusable data-action="saveTmdb">Enregistrer les réglages</button><button class="button quiet" data-focusable data-action="refresh">Actualiser le catalogue</button><button class="button quiet" data-focusable data-action="logout">Choisir un autre compte</button><button class="button quiet" data-focusable data-action="clearHistory">Effacer l’historique</button></div><p class="form-help">Version iPhone · 1.11.12.</p><section class="tmdb-credits" aria-label="Crédits"><h3>Crédits</h3><img src="assets/tmdb.svg" alt="TMDB"><p>This product uses the TMDB API but is not endorsed or certified by TMDB.</p><p>Portraits complémentaires fournis par <a data-focusable href="https://www.tvmaze.com/" target="_blank" rel="noopener noreferrer">TVmaze</a> (CC BY-SA).</p></section></div></div>');}
function accountForm(account,inSettings){
  account=account||{};
  return '<form id="loginForm" class="account-form">'+
    '<label for="server">Adresse du serveur</label><input data-focusable id="server" type="url" placeholder="https://mon-serveur:port" value="'+e(account.server||'')+'" required autocomplete="url" spellcheck="false">'+
    '<label for="user">Identifiant</label><input data-focusable id="user" value="'+e(account.user||'')+'" required autocomplete="username" autocapitalize="none" spellcheck="false">'+
    '<label for="password">Mot de passe</label><input data-focusable id="password" type="password" value="'+e(account.password||'')+'" required autocomplete="current-password">'+
    '<p class="form-help">Le compte est enregistré sur cet appareil, sans chiffrement.</p>'+
    '<div id="loginError" class="message-error" role="status"></div>'+
    '<button data-focusable class="button primary" type="submit">'+(inSettings?'Enregistrer le compte':'Enregistrer et se connecter')+'</button>'+
    (inSettings||state.accounts.length?'<button type="button" data-focusable class="button quiet" data-action="accountCancel">Annuler</button>':'')+'</form>';
}
function accountList(inSettings){
  return state.accounts.map(function(account,index){
    var current=index===state.activeAccount;
    var label=account.user+' · '+new URL(account.server).host;
    var attr=' data-focusable data-account="'+index+'" ';
    return '<div class="account-row"><button class="button '+(current?'primary':'quiet')+'"'+attr+'data-action="accountOpen" '+(current?'aria-current="true"':'')+'>'+txt(label)+(current?' · Actif':'')+'</button>'+
      (inSettings?'<button class="button quiet"'+attr+'data-action="accountEdit">Modifier</button><button class="button quiet"'+attr+'data-action="accountRemove">Supprimer</button>':'')+'</div>';
  }).join('');
}
function login(){
  stopTileProgrammes();clearInterval(guideClockTimer);
  var showForm=state.showAccountForm||!state.accounts.length;
  root.innerHTML='<div class="login-page"><section class="login-intro">'+brand()+'</section><section class="login-card"><h2>Connexion Xtream</h2>'+
    (showForm?accountForm(null,false):'<div id="loginError" class="message-error" role="status"></div>'+accountList(false)+'<button class="button" data-focusable data-action="accountAdd">Ajouter un compte</button>')+
    '<button data-focusable data-action="demo" class="demo-btn">Explorer la démonstration sans abonnement</button></section></div>';
}
function render(){if(state.view==='login')return login();if(state.view==='home')return home();if(state.view==='live')return live();if(state.view==='replay')return replayPage();if(state.view==='vod'||state.view==='series')return library(state.view);if(state.view==='detail')return detail();if(state.view==='search')return search();if(state.view==='favorites')return favorites();return settings();}
function focusFirst(){requestAnimationFrame(function(){if(state.playing||root.contains(document.activeElement))return;var first=state.view==='detail'?root.querySelector('[data-action="play"]'):
  root.querySelector('.topbar [data-view="'+CSS.escape(state.view)+'"]');
  first=first||root.querySelector('[data-focusable]');if(first)first.focus({preventScroll:true});});}
function focusRelevant(action,val){requestAnimationFrame(function(){var query='[data-action="'+action+'"]'+(val?'[data-'+(action==='quality'?'quality':'category')+'="'+CSS.escape(val)+'"]':'');var focus=root.querySelector(query)||root.querySelector('[data-focusable]');if(focus)focus.focus();});}
function toast(text){var el=document.getElementById('toast');el.textContent=text;el.hidden=false;clearTimeout(toastTimer);toastTimer=setTimeout(function(){el.hidden=true;},3500);}
function modal(title,content,focusClose){hideCatalogBanner();var o=document.getElementById('overlay');previousFocus=document.activeElement;o.hidden=false;o.innerHTML='<div class="modal" role="dialog" aria-modal="true"><h2>'+txt(title)+'</h2>'+content+'<div class="actions"><button data-focusable class="button primary" data-action="closeModal">Fermer</button></div></div>';requestAnimationFrame(function(){var button=o.querySelector(focusClose?'[data-action="closeModal"]':'[data-focusable]');if(button)button.focus();});}
function closeModal(){state.playbackChoice=null;clearTimeout(nextTimer);var o=document.getElementById('overlay');
  o.classList.remove('live-quick-overlay');o.hidden=true;o.innerHTML='';if(previousFocus&&previousFocus.isConnected){
  previousFocus.focus();
  if(state.playing&&previousFocus.dataset.videoAction)revealVideo();
}}
function trailerVideoId(value){
  value=String(value||'').trim();
  if(/^[A-Za-z0-9_-]{11}$/.test(value))return value;
  try{
    var url=new URL(value);
    if(!/^https?:$/.test(url.protocol))return '';
    var host=url.hostname.toLowerCase();
    var parts=url.pathname.split('/').filter(Boolean);
    var videoId=host==='youtu.be'?parts[0]:
      /(^|\.)youtube(?:-nocookie)?\.com$/.test(host)?url.searchParams.get('v')||parts[1]:'';
    return /^[A-Za-z0-9_-]{11}$/.test(videoId||'')?videoId:'';
  }catch(_e){return '';}
}
function showTrailer(item){
  if(!item)return;
  var videoId=trailerVideoId(item.trailer);
  var url=videoId?'https://www.youtube.com/watch?v='+videoId:
    'https://www.youtube.com/results?search_query='+encodeURIComponent(TMDB.cleanTitle(item.name)+' bande-annonce officielle');
  modal('Bande-annonce · '+item.name,
    (videoId?'<p>La bande-annonce s’ouvre dans YouTube sur la TV.</p>':'<p>Aucun lien direct dans la fiche. Tu peux rechercher la bande-annonce sur YouTube.</p>')+
    '<button class="button primary" data-focusable data-action="openTrailer" data-url="'+e(url)+'">'+
    (videoId?'Ouvrir sur YouTube':'Rechercher sur YouTube')+'</button>');
}
function launchTrailer(url){
  var safe;
  try{safe=new URL(url);}catch(_e){return;}
  if(safe.origin!=='https://www.youtube.com'||['/watch','/results'].indexOf(safe.pathname)===-1)return;
  function openBrowser(){
    var popup=window.open(safe.href,'_blank');
    if(popup){try{popup.opener=null;}catch(_e){}closeModal();}
    else toast('Impossible d’ouvrir le navigateur sur cet appareil.');
  }
  if(window.tizen&&tizen.application&&tizen.ApplicationControl){
    try{
      var control=new tizen.ApplicationControl('http://tizen.org/appcontrol/operation/view',safe.href,null,null);
      tizen.application.launchAppControl(control,null,closeModal,openBrowser);
      return;
    }catch(_e){}
  }
  openBrowser();
}
function importFavorites(){
  var legacy=getStore('favorites',[]);
  if(!Array.isArray(legacy)||!legacy.length)return false;
  var updated=Array.from(new Set(state.favorites.concat(legacy)));
  if(!saveProfile('favorites',updated))return false;
  state.favorites=updated;
  try{localStorage.removeItem(STORE+'favorites');}catch(_e){}
  return true;
}
function favorite(item,keepScreen){
  if(!item)return;
  var present=isFavorite(item);
  var updated=present?state.favorites.filter(function(id){return id!==item.id;}):[item.id].concat(state.favorites);
  if(state.activeAccount!==null&&!saveProfile('favorites',updated)){toast('Impossible d’enregistrer Ma liste.');return;}
  state.favorites=updated;
  if(!keepScreen)renderInPlace();
  toast(present?'Retiré de Ma liste':'Ajouté à Ma liste');
}
var playbackRequest=0;
function setResumeHidden(itemId,hidden){
  var current=state.preferences.hiddenResume||[];
  if(current.includes(itemId)===hidden)return true;
  var ids=hidden?current.concat(itemId):current.filter(function(id){return id!==itemId;});
  var preferences=Object.assign({},state.preferences,{hiddenResume:ids});
  if(!saveProfile('preferences',preferences))return false;
  state.preferences=preferences;
  return true;
}
function storeViewing(item,episode,complete){
  if(!item||item.type==='live'||state.demo||!profileStore('viewing'))return;
  var time=player.timeline();
  if(!time){
    if(!complete)return;
    time=Viewing.entry(state.viewing,item,episode)||{};
  }
  if(item.type==='replay'&&time.current!==undefined){
    if(!complete&&time.current<5000)return;
    var total=item.programme.end-item.programme.start;
    time={current:Math.min(total,state.replayOffset+time.current),duration:total};
  }
  var updated=Viewing.record(state.viewing,item,episode,state.playingSeason,time,complete);
  if(updated!==state.viewing){
    state.viewing=updated;
    if(saveProfile('viewing',updated)&&!complete)setResumeHidden(item.id,false);
  }
}
function saveOnSuspend(){
  if(state.playing&&!player.seeking)storeViewing(state.playing,state.currentEpisode,false);
}
document.addEventListener('visibilitychange',function(){if(document.hidden)saveOnSuspend();});
window.addEventListener('pagehide',saveOnSuspend);
function finishPlayback(item,episode){
  storeViewing(item,episode,true);
  var next=Viewing.nextEpisode(item,episode);
  var origin=state.playOrigin;
  if(next){
    var seasons=state.preferences.seasons||(state.preferences.seasons={});
    seasons[item.id]=next.season;
    if(state.view==='detail')state.activeSeason=next.season;
    saveProfile('preferences',state.preferences);
  }
  stopPlay(true);
  if(!next){toast('Lecture terminée');return;}
  var automatic=(state.preferences.autoplay!==false);
  var request=playbackRequest;
  var client=state.client;
  state.nextEpisode={item:item,episode:next.episode,origin:origin};
  modal('Épisode suivant','<p>'+txt(next.episode.title||'Épisode suivant')+'</p>'+
    (automatic?'<p id="nextCountdown" role="status">Lecture dans 10 s</p>':'')+
    '<button class="button primary" data-focusable data-action="nextEpisode">Lire maintenant</button>');
  if(automatic){
    var left=10;
    function tick(){
      if(request!==playbackRequest||client!==state.client||document.getElementById('overlay').hidden)return;
      if(--left<=0){playNext();return;}
      document.getElementById('nextCountdown').textContent='Lecture dans '+left+' s';
      nextTimer=setTimeout(tick,1000);
    }
    nextTimer=setTimeout(tick,1000);
  }
}
function playNext(){
  var next=state.nextEpisode;
  state.nextEpisode=null;
  closeModal();
  if(next)startPlay(next.item,next.episode,null,next.origin);
}
function requestPlayback(item,episode,element,origin){
  if(!item)return;
  var progress=Viewing.entry(state.viewing,item,episode);
  if(!progress||progress.complete||!(progress.position>0))return startPlay(item,episode,element,origin);
  playbackRequest++;
  if(element&&element.isConnected)element.focus({preventScroll:true});
  state.playbackChoice={item:item,episode:episode,progress:progress,origin:origin||navigationSnapshot(element||document.activeElement)};
  var title=episode&&episode.title?item.name+' · '+episode.title:item.name;
  modal('Reprendre la lecture ?', '<p>'+txt(title)+'</p><div class="actions">'+
    '<button class="button primary" data-focusable data-action="confirmResume">Reprendre à '+formatTime(progress.position)+'</button>'+
    '<button class="button quiet" data-focusable data-action="confirmRestart">Recommencer depuis le début</button></div>');
}
function discardViewingEntry(progress){
  state.viewing=state.viewing.filter(function(entry){return entry!==progress;});
  saveProfile('viewing',state.viewing);
}
function resumeCardOptions(card){
  var item=findItem(card.dataset.id);
  var series=item&&item.type==='series';
  var season=card.dataset.season;
  var title=card.querySelector('.tile-caption strong').textContent;
  var seriesLabel=season==='0'?'Ouvrir les épisodes spéciaux':season?'Ouvrir la saison '+season:'Ouvrir la fiche de la série';
  modal('Options de reprise','<p>'+txt(title)+'</p><div class="actions">'+
    (series?'<button class="button primary" data-focusable data-action="resumeCardSeries">'+txt(seriesLabel)+'</button>':'')+
    '<button class="button quiet" data-focusable data-action="resumeCardHide">Retirer de Reprendre la lecture</button></div>',!series);
}
async function resumeFromRail(item,element){
  if(!item)return;
  var episodeId=element.dataset.episode;
  var client=state.client;
  var view=state.view;
  var origin=navigationSnapshot(element);
  if(item.type==='vod')return requestPlayback(item,null,element,origin);
  var request=++playbackRequest;
  try{
    if(!Viewing.episodes(item).length){
      var details=await client.details(item);
      if(request!==playbackRequest||client!==state.client||state.view!==view)return;
      if(details.episodes)item.episodes=details.episodes;
    }
    var match=Viewing.episodes(item).find(function(candidate){return String(candidate.episode.id)===episodeId;});
    if(match)return requestPlayback(item,match.episode,element,origin);
    toast('Cet épisode est indisponible dans le catalogue.');
  }catch(error){toast(error.message);}
}
async function resumeReplay(element){
  var record=state.viewing.find(function(progress){return progress.item===element.dataset.id;});
  var client=state.client;
  if(!record||!record.replay||!client)return;
  var channel=findItem(record.replay.channelId);
  if(!replayProgressItem(record,channel))return toast('Cette archive a expiré.');
  var origin=navigationSnapshot(element);
  var request=++playbackRequest;
  var view=state.view;
  try{
    var programmes=await client.replayProgrammes(channel);
    if(request!==playbackRequest||client!==state.client||state.view!==view)return;
    var programme=programmes.find(function(entry){return entry.start===record.replay.start;});
    if(programme)return requestPlayback(replayItem(channel,programme),null,element,origin);
    state.viewing=state.viewing.filter(function(entry){return entry!==record;});
    saveProfile('viewing',state.viewing);renderInPlace();
    toast('Cette archive n’est plus disponible.');
  }catch(_error){
    if(request===playbackRequest&&client===state.client&&state.view===view)toast('Impossible de vérifier cette archive.');
  }
}
function showLiveProgramme(channel,request){
  var banner=document.getElementById('video-live-programme');
  banner.hidden=!channel;
  banner.innerHTML='';
  if(!channel)return;
  var logo=uri(channel.image);
  if(logo)banner.innerHTML='<img src="'+logo+'" alt="">';
  var image=banner.querySelector('img');
  if(image)image.onerror=function(){image.remove();};
  var client=state.client;
  if(!client)return;
  client.programmes(channel).then(function(entries){
    if(request!==playbackRequest||state.playing!==channel)return;
    var now=Date.now();
    var programme=EPG.nowNext(entries,now).current;
    if(!programme)return;
    var value=Math.round(100*(now-programme.start)/(programme.end-programme.start));
    var info=document.createElement('div');
    info.innerHTML='<strong>'+txt(programme.title)+'</strong><small>'+guideClock.format(programme.start)+' – '+
      guideClock.format(programme.end)+'</small><progress aria-label="Progression du programme" value="'+value+'" max="100"></progress>';
    banner.appendChild(info);
  });
}
var playbackRetryDelays=[1000,3000,6000,10000];
var seekThumbnailSource=null;
var seekJump=null;
var seekBubble=document.getElementById('video-seek-preview');
var seekFrame=document.getElementById('video-seek-frame');
var seekImage=seekFrame.querySelector('img');
var seekTime=document.getElementById('video-seek-time');
seekImage.onload=seekImage.onerror=updateVideoControls;
function positionSeekBubble(){
  if(seekBubble.hidden)return;
  var trackWidth=seekBubble.parentNode.clientWidth;
  var halfWidth=seekBubble.offsetWidth/2;
  var center=trackWidth*Number(seekBubble.dataset.fraction);
  seekBubble.style.left=Math.max(halfWidth,Math.min(trackWidth-halfWidth,center))+'px';
}
function clearSeekPreview(){
  state.seekPreview=null;
  seekJump=null;
  if(seekThumbnailSource&&seekThumbnailSource.controller)seekThumbnailSource.controller.abort();
  seekThumbnailSource=null;
  seekBubble.hidden=true;
  seekFrame.hidden=true;
  seekImage.removeAttribute('src');
}
function renderSeekPreview(position,duration){
  var source=seekThumbnailSource;
  seekBubble.hidden=position===null||!duration||state.playing.type==='replay';
  if(seekBubble.hidden)return;
  if(source&&source.segments===null&&!source.loading){
    source.loading=true;
    var controller=typeof AbortController==='function'?new AbortController():null;
    source.controller=controller;
    var timeout=controller&&setTimeout(function(){controller.abort();},6000);
    SeekThumbnails.load(source.url,controller&&controller.signal||undefined)
      .then(function(segments){source.segments=segments;})
      .catch(function(){source.segments=[];})
      .then(function(){
        clearTimeout(timeout);
        if(seekThumbnailSource===source)updateVideoControls();
      });
  }
  seekTime.textContent=formatTime(position);
  seekBubble.dataset.fraction=Math.min(1,Math.max(0,position/duration));
  var frame=source&&source.segments&&SeekThumbnails.frameAt(source.segments,Math.min(position,duration-1)/1000);
  if(!frame)seekFrame.hidden=true;
  else{
    var columns=frame.columns||1,rows=frame.rows||1;
    seekFrame.style.height=(frame.ratio?Math.max(54,Math.min(144,192*frame.ratio)):108)+'px';
    seekImage.style.width=columns*100+'%';
    seekImage.style.height=rows*100+'%';
    seekImage.style.left=-(frame.column||0)*100+'%';
    seekImage.style.top=-(frame.row||0)*100+'%';
    if(seekImage.getAttribute('src')!==frame.url){
      seekFrame.hidden=true;
      seekImage.src=frame.url;
    }else seekFrame.hidden=!seekImage.complete||!seekImage.naturalWidth;
  }
  positionSeekBubble();
}
async function startPlay(item,ep,element,origin,retry){
  if(!item)return;
  hideCatalogBanner();
  if(!state.playing)state.playOrigin=origin||navigationSnapshot(element||document.activeElement);
  clearTimeout(toastTimer);
  document.getElementById('toast').hidden=true;
  var request=++playbackRequest;
  clearTimeout(videoRetryTimer);
  clearTimeout(videoStartupTimer);
  clearInterval(watchTimer);
  player.close();
  state.playing=item;state.currentEpisode=ep||null;
  state.playingSeason=ep?(Viewing.episodes(item).find(function(candidate){return candidate.episode===ep;})||{}).season:null;
  if(state.playingSeason){
    var seasons=state.preferences.seasons||(state.preferences.seasons={});
    seasons[item.id]=state.playingSeason;
    if(state.view==='detail')state.activeSeason=state.playingSeason;
    saveProfile('preferences',state.preferences);
  }
  if(item.type==='live'){
    state.history=[item.id].concat(state.history.filter(function(x){return x!==item.id;})).slice(0,40);
    if(profileStore('history'))saveProfile('history',state.history);else setStore('history',state.history);
  }
  var progress=Viewing.entry(state.viewing,item,ep);
  var resumeAt=progress&&!progress.complete?progress.position:0;
  state.replayOffset=item.type==='replay'?Math.max(0,Math.floor(Math.min(resumeAt,item.programme.end-item.programme.start-1)/60000))*60000:0;
  var layer=document.getElementById('videoLayer');layer.hidden=false;
  var live=item.type==='live';
  document.getElementById('video-controls').hidden=live;
  document.getElementById('live-controls').hidden=!live;
  videoButton('livePlay').hidden=true;
  showLiveProgramme(live?item:null,request);
  clearInterval(videoStatusTimer);
  state.videoError=false;state.videoPhase=null;
  document.getElementById('video-failure').hidden=true;
  videoButton('return').textContent=state.view==='detail'?'Retour à la fiche':'Retour';
  state.subtitleTrack=null;state.audioTrack=null;clearSeekPreview();
  var preferences=state.preferences.tracks||{};
  state.pendingTracks={audio:preferences.audio,subtitle:preferences.subtitle};
  state.trackRestoreDeadline=0;
  showCaption();
  resetVideoControls();
  revealVideo(live?null:'toggle');
  if(live)document.activeElement.blur();
  document.getElementById('video-title').textContent=ep&&ep.title?item.name+' · '+ep.title:item.name;
  document.getElementById('video-kind').textContent=live?'EN DIRECT':item.type==='replay'?'REPLAY':'VIDÉO À LA DEMANDE';
  var format='';
  var attempt=retry?retry.attempt:0;
  var playingSince=0;
  var attemptLabel=attempt?'Reconnexion '+attempt+'/'+playbackRetryDelays.length:'';
  var message=document.getElementById('video-message');
  function setPhase(phase,percent){
    if(request!==playbackRequest||state.videoError)return;
    var previous=state.videoPhase;
    state.videoPhase=phase;
    if(phase==='buffering'&&previous==='playing'){
      if(Date.now()-playingSince>=60000)attempt=0;
      playingSince=0;
      armPlaybackTimeout(15000);
    }
    if(phase==='playing'&&previous!=='playing')playingSince=Date.now();
    var labels={connecting:'Connexion au flux…',preparing:'Préparation de la vidéo…',buffering:'Mise en mémoire tampon…',ready:'Touchez Lire pour démarrer la vidéo.',playing:''};
    var amount=typeof percent==='number'?Math.max(0,Math.min(100,Math.round(percent))):null;
    var text=phase==='buffering'&&amount!==null?'Mise en mémoire tampon · '+amount+' %':labels[phase];
    if(phase==='playing')attemptLabel='';
    if(text&&attemptLabel)text=attemptLabel+' · '+text;
    if(message.textContent!==text)message.textContent=text;
    if(phase==='playing'||phase==='ready')clearTimeout(videoStartupTimer);
    if(phase==='ready'){
      videoButton('livePlay').hidden=!live;
      revealVideo(live?'livePlay':'toggle');
    }
    if(phase==='playing')videoButton('livePlay').hidden=true;
    else if(phase==='buffering')revealVideo();
  }
  function fail(error,terminal,code,transient){
    if(request!==playbackRequest||state.videoError)return;
    if(terminal===false){toast(error);return;}
    clearTimeout(videoStartupTimer);
    clearInterval(watchTimer);
    clearInterval(videoStatusTimer);
    if(player.playing&&!player.seeking)storeViewing(item,ep,false);
    var pendingRequest=++playbackRequest;
    player.close();
    clearSeekPreview();
    showCaption();
    var safeCode=String(code||'');
    if(playingSince&&Date.now()-playingSince>=60000)attempt=0;
    var recoverable=transient||/CONNECTION|NETWORK|TIMEOUT|TIMED_OUT/.test(safeCode)||
      (live&&!/UNSUPPORTED|NOT_SUPPORTED|INVALID_URI|DRM/.test(safeCode));
    if(!state.demo&&state.client&&recoverable&&attempt<playbackRetryDelays.length){
      var nextAttempt=attempt+1;
      state.videoPhase='connecting';
      message.textContent='Signal interrompu · Reconnexion '+nextAttempt+'/'+playbackRetryDelays.length+'…';
      revealVideo();
      videoRetryTimer=setTimeout(function(){
        if(pendingRequest===playbackRequest)startPlay(item,ep,null,null,{attempt:nextAttempt});
      },playbackRetryDelays[attempt]);
      return;
    }
    state.videoError=true;
    message.textContent=error+(/^[A-Z][A-Z0-9_]{2,60}$/.test(safeCode)?' · '+safeCode:'')+
      (format?' (format déclaré : '+format+')':'');
    document.getElementById('video-controls').hidden=true;
    document.getElementById('live-controls').hidden=true;
    document.getElementById('video-failure').hidden=false;
    videoButton('retry').hidden=state.demo||!state.client;
    revealVideo(videoButton('retry').hidden?'return':'retry');
  }
  setPhase('connecting');
  if(state.demo||!state.client){
    fail('Aucune vidéo dans le catalogue de démonstration.');
    return;
  }
  function armPlaybackTimeout(delay){
    clearTimeout(videoStartupTimer);
    videoStartupTimer=setTimeout(function(){
      if(request!==playbackRequest)return;
      var error=state.videoPhase==='connecting'?'Le fournisseur met trop de temps à répondre.':
        state.videoPhase==='buffering'?'La mise en mémoire tampon n’aboutit pas.':'La vidéo n’a pas démarré dans le délai prévu.';
      fail(error,true,null,true);
    },delay);
  }
  armPlaybackTimeout(45000);
  var url;
  try{
    if(item.type==='replay')url=state.client.replayUrl(item,state.replayOffset/60000);
    else url=item.type==='vod'?await state.client.vodUrl(item):state.client.mediaUrl(item,ep);
  }catch(_e){fail('Impossible de préparer le lien de lecture.');return;}
  if(request!==playbackRequest)return;
  if((item.type==='vod'||ep)&&/\.m3u8(?:[?#]|$)/i.test(url)){
    seekThumbnailSource={url:url,segments:null};
  }
  format=item.type==='vod'&&url?url.slice(url.lastIndexOf('.')+1).toUpperCase():'';
  player.start(url,fail,function(){
    if(live)fail('Le signal de la chaîne a été interrompu.',true,null,true);
    else finishPlayback(item,ep);
  },live?null:showCaption,resumeAt-state.replayOffset,setPhase);
  if(request!==playbackRequest)return;
  videoStatusTimer=setInterval(updateVideoControls,500);
  updateVideoControls();
  clearInterval(watchTimer);
  watchTimer=setInterval(function(){
    if(!state.playing||!player.playing||player.seeking)return;
    if(live){
      state.watch[item.id]=(state.watch[item.id]||0)+15;
      if(profileStore('watch'))saveProfile('watch',state.watch);else setStore('watch',state.watch);
    }else storeViewing(item,ep,false);
  },15000);
  revealVideo();}
function videoButton(action){return document.querySelector('[data-video-action="'+action+'"]');}
function formatTime(ms){
  var total=Math.floor((Number.isFinite(ms)?Math.max(0,ms):0)/1000);
  var seconds=String(total%60).padStart(2,'0');
  if(total<3600)return Math.floor(total/60)+':'+seconds;
  return Math.floor(total/3600)+':'+String(Math.floor(total/60)%60).padStart(2,'0')+':'+seconds;
}
function resetVideoControls(){
  document.getElementById('video-current').textContent='0:00';
  document.getElementById('video-duration').textContent='—';
  var progress=videoButton('timeline');progress.disabled=true;progress.min=0;progress.max=1;progress.value=0;
  videoButton('toggle').textContent='▶ Lire';
}
function updateVideoControls(){
  if(!state.playing)return;
  if(state.playing.type==='live')return;
  if(player.playing&&!player.seeking)restoreTracks();
  videoButton('toggle').textContent=player.playing?'⏸ Pause':'▶ Lire';
  var timeline=player.timeline();
  if(!timeline)return;
  var offset=state.replayOffset;
  var duration=Number.isFinite(timeline.duration)?Math.max(0,timeline.duration):0;
  var progress=document.getElementById('video-progress');
  var position=state.seekPreview===null?timeline.current+offset:state.seekPreview;
  progress.disabled=!duration;
  progress.min=offset;progress.max=offset+(duration||1);progress.value=duration?position:offset;
  progress.style.setProperty('--seek-progress',(duration?Math.min(100,(position-offset)/duration*100):0)+'%');
  progress.setAttribute('aria-valuetext',formatTime(position));
  document.getElementById('video-current').textContent=formatTime(state.playing.type==='replay'?position:timeline.current+offset);
  document.getElementById('video-duration').textContent=duration?formatTime(duration+offset):'—';
  if(seekJump&&Date.now()>=seekJump.until)seekJump=null;
  renderSeekPreview(state.seekPreview!==null?state.seekPreview:seekJump?seekJump.position:null,duration);
}
function revealVideo(action){
  clearTimeout(videoTimer);
  var shade=document.getElementById('videoShade');
  shade.hidden=false;
  if(action)videoButton(action).focus({preventScroll:true});
  videoTimer=setTimeout(function(){
    if(player.playing&&!state.videoError&&state.videoPhase!=='buffering'&&state.seekPreview===null&&document.getElementById('overlay').hidden){
      if(shade.contains(document.activeElement))document.activeElement.blur();
      shade.hidden=true;
    }
  },5000);
}
function stopPlay(completed){
  var origin=state.playOrigin;
  if(!completed&&!player.seeking)storeViewing(state.playing,state.currentEpisode,false);
  playbackRequest++;
  clearTimeout(videoRetryTimer);
  clearInterval(watchTimer);clearInterval(videoStatusTimer);clearTimeout(videoTimer);clearTimeout(videoStartupTimer);
  clearSeekPreview();
  showCaption();
  player.close();state.playing=null;
  document.getElementById('videoLayer').hidden=true;
  render();
  if(origin)restoreNavigation(origin,true);else focusFirst();
}
function showCaption(duration,text){
  clearTimeout(captionTimer);
  var caption=document.getElementById('videoCaption');
  caption.textContent=state.subtitleTrack!==null&&text?text:'';
  caption.hidden=!caption.textContent;
  if(!caption.hidden)captionTimer=setTimeout(function(){caption.hidden=true;},Number(duration)>0?Number(duration):3500);
}
function trackIdentity(track){
  if(!track)return {};
  var language=String(track.language||'').trim().toLowerCase().replace(/_/g,'-');
  var aliases={fra:'fr',fre:'fr',eng:'en',spa:'es',ger:'de',deu:'de',ita:'it',por:'pt',jpn:'ja',zho:'zh',chi:'zh',ara:'ar',rus:'ru',kor:'ko'};
  if(/^(?:und|unknown|mul)(?:-|$)/.test(language))language='';
  var parts=language.split('-');
  parts[0]=aliases[parts[0]]||parts[0];
  return {language:parts.join('-'),label:String(track.label||'').trim().toLowerCase(),
    original:track.original,forced:track.forced,sound:track.sound};
}
function matchTrack(tracks,preferred){
  if(!preferred)return null;
  var valid=tracks.map(function(track){return {track:track,identity:trackIdentity(track)};});
  function choose(test){
    var result=valid.find(function(candidate){return test(candidate.identity);});
    return result&&result.track;
  }
  function sameRole(id){
    return (preferred.original===undefined||id.original===preferred.original)&&
      (preferred.forced===undefined||id.forced===preferred.forced);
  }
  return (preferred.label&&choose(function(id){return sameRole(id)&&id.label===preferred.label&&(!preferred.language||id.language===preferred.language);}))||
    (preferred.language&&preferred.sound&&choose(function(id){return id.language===preferred.language&&sameRole(id)&&id.sound===preferred.sound;}))||
    (preferred.language&&choose(function(id){return id.language===preferred.language&&sameRole(id);}))||
    (preferred.language&&choose(function(id){return id.language===preferred.language;}))||
    (preferred.language&&choose(function(id){return id.language.split('-')[0]===preferred.language.split('-')[0];}));
}
function restoreTracks(){
  if(!state.pendingTracks.audio&&!state.pendingTracks.subtitle)return;
  if(!state.trackRestoreDeadline)state.trackRestoreDeadline=Date.now()+15000;
  if(Date.now()>state.trackRestoreDeadline)return;
  ['audio','subtitle'].forEach(function(kind){
    var preferred=state.pendingTracks[kind];
    if(!preferred)return;
    if(preferred.disabled){state.pendingTracks[kind]=null;return;}
    var subtitles=kind==='subtitle';
    var track=matchTrack(player.tracks(subtitles?'TEXT':'AUDIO'),preferred);
    if(!track)return;
    var index=Number(track.index);
    var applied=subtitles?player.selectSubtitle(index):player.selectAudio(index);
    if(!applied)return;
    if(subtitles)state.subtitleTrack=index;else state.audioTrack=index;
    state.pendingTracks[kind]=null;
  });
}
function rememberTrack(kind,index){
  state.pendingTracks[kind]=null;
  var preferences=state.preferences.tracks||(state.preferences.tracks={});
  if(index===null)preferences[kind]={disabled:true};
  else{
    var selected=player.tracks(kind==='subtitle'?'TEXT':'AUDIO').find(function(track){return Number(track.index)===index;});
    var identity=trackIdentity(selected);
    if(identity.language||identity.label)preferences[kind]=identity;else delete preferences[kind];
  }
  saveProfile('preferences',state.preferences);
}
function trackLabel(track,subtitles,index){
  var identity=trackIdentity(track);
  var language=identity.language.split('-')[0];
  var names={fr:'Français',en:'Anglais',es:'Espagnol',de:'Allemand',it:'Italien',pt:'Portugais',
    ja:'Japonais',zh:'Chinois',ru:'Russe',ar:'Arabe',ko:'Coréen',nl:'Néerlandais'};
  var label=track.label;
  var name=names[language]||(language?identity.language.toUpperCase():'');
  var details=[];
  if(subtitles&&track.forced)details.push('Sous-titres forcés');
  if(!subtitles&&track.sound)details.push(track.sound);
  if(!subtitles&&track.original)details.push('Version originale');
  var description=label;
  if(description&&name&&description.toLowerCase()===name.toLowerCase())description='';
  if(/^(?:VO|Original(?: audio)?|Version originale|Forced|Forc[ée]s?|Sous-titres forc[ée]s?)$/i.test(description))description='';
  if(subtitles&&track.forced)description=description.replace(/\b(?:forced|forc[ée]s?)\b/ig,'').trim();
  if(!subtitles&&track.original)description=description.replace(/\b(?:VO|Version originale|Original(?: audio)?)\b/ig,'').trim();
  if(track.sound)description=description.replace(track.sound,'').trim();
  description=description.replace(/^[ ·,:()\[\]-]+|[ ·,:()\[\]-]+$/g,'').trim();
  if(description&&(!name||description.toLowerCase()!==name.toLowerCase()))details.unshift(description);
  if(name)details.unshift(name);
  return details.join(' · ')||'Piste '+(index+1);
}
function showTracks(subtitles){
  var tracks=player.tracks(subtitles?'TEXT':'AUDIO');
  var labels=tracks.map(function(track,index){return trackLabel(track,subtitles,index);});
  var buttons=tracks.map(function(track,i){
    var label=labels[i];
    if(labels.indexOf(label)!==labels.lastIndexOf(label))label+=' · Piste '+(i+1);
    return '<button class="button" data-focusable data-action="'+(subtitles?'subtitleSelect':'audioSelect')+'" data-track="'+e(track.index)+'" aria-pressed="'+((subtitles?state.subtitleTrack:state.audioTrack)===Number(track.index))+'">'+txt(label)+'</button>';
  }).join('');
  var off='<button class="button quiet" data-focusable data-action="subtitleSelect" data-track="" aria-pressed="'+(state.subtitleTrack===null)+'">Désactivés</button>';
  modal(subtitles?'Sous-titres':'Piste audio',tracks.length?'<div class="actions video-subtitle-options">'+buttons+(subtitles?off:'')+'</div>':
    '<p>'+(subtitles?'Aucune piste de sous-titres disponible.':'Aucune piste audio sélectionnable.')+'</p>',!tracks.length);
}
function videoAction(action){
  if(action==='close'||action==='return')return stopPlay();
  if(action==='livePlay'){player.toggle();return;}
  if(action==='channels')return quickChannels();
  if(action==='previous'||action==='next')return zap(action==='next'?1:-1);
  if(action==='retry')return startPlay(state.playing,state.currentEpisode);
  if(action==='subtitles'||action==='audio')return showTracks(action==='subtitles');
  if(action==='timeline'){
    if(state.seekPreview!==null&&player.seeking)return;
    if(state.seekPreview!==null)player.seekTo(state.seekPreview-state.replayOffset);
    state.seekPreview=null;seekJump=null;showCaption();
  }
  if(action==='toggle'){player.toggle();if(!player.playing)storeViewing(state.playing,state.currentEpisode,false);}
  if(action==='rewind'||action==='forward'){
    var timeline=player.timeline();
    if(timeline&&!player.seeking){
      var position=timeline.current+(action==='rewind'?-30000:30000);
      state.seekPreview=null;
      showCaption();player.seekTo(position);
      if(Number.isFinite(timeline.duration)&&timeline.duration>0){
        seekJump={position:Math.max(0,Math.min(timeline.duration,position)),until:Date.now()+1800};
      }
    }
  }
  updateVideoControls();revealVideo();
}
videoButton('timeline').addEventListener('input',function(evt){
  state.seekPreview=Number(evt.target.value);updateVideoControls();revealVideo();
});
videoButton('timeline').addEventListener('change',function(){videoAction('timeline');});
document.getElementById('videoLayer').addEventListener('click',function(evt){
  var button=evt.target.closest('[data-video-action]');
  if(button){
    if(button.dataset.videoAction!=='timeline')videoAction(button.dataset.videoAction);
  }else if(state.playing)revealVideo();
});
function zap(delta){
  var current=state.playing;
  if(!current)return;
  var key=Catalog.channelKey(current.name);
  function channelIndex(channels){
    return channels.findIndex(function(channel){return Catalog.channelKey(channel.name)===key;});
  }
  var list=liveChannels();
  var index=channelIndex(list);
  if(index<0){list=Catalog.distinctQuality(state.catalog.live,'all',true);index=channelIndex(list);}
  if(index>=0&&list.length>1)startPlay(list[(index+delta+list.length)%list.length]);
}
async function openItem(item,element,season){if(!item)return;if(item.type==='live'){startPlay(item,null,element);return;}
  var fromDetail=state.view==='detail';
  if(!fromDetail)state.from=['vod','series','favorites','home','search'].indexOf(state.view)>=0?state.view:'home';
  state.detailOrigin={category:state.category,search:state.search,searchRole:state.searchRole,filter:state.filter,limit:state.limit,navigation:navigationSnapshot(element),
    parent:fromDetail?{item:state.selected,season:state.activeSeason,request:state.detailRequest,loading:state.detailLoading,origin:state.detailOrigin}:null};
  state.selected=item;state.view='detail';state.activeSeason=season||(state.preferences.seasons||{})[item.id]||null;
  state.detailLoading=!state.demo&&!state.detailCache[item.id];
  render();focusFirst();
  if(!state.detailLoading)return;
  var client=state.client;
  state.detailRequest=loadDetail(item,client);
}
async function loadDetail(item,client){
  var updates={};
  var tmdbId=item.tmdbId;
  try{
    var d=await client.details(item);var info=d.info||d;
    tmdbId=(d.movie_data&&d.movie_data.tmdb_id)||info.tmdb_id||info.tmdb||tmdbId;
    var core=item.type==='vod'?Catalog.film(Object.assign({},item,{stream_id:item.streamId,info:info})):Catalog.series(Object.assign({},item,{series_id:item.streamId,info:info}));
    Object.keys(core).forEach(function(k){if(core[k]!==undefined && core[k]!==null && core[k]!=='' && !(Array.isArray(core[k])&&!core[k].length))updates[k]=core[k];});
    if(item.type==='series'&&d.episodes)updates.episodes=d.episodes;
  }catch(err){toast('Détails du fournisseur : '+err.message);}
  if(state.tmdbKey){try{var enrich=await TMDB.enrich(Object.assign({},item,{tmdbId:tmdbId,releaseDate:updates.releaseDate||item.releaseDate}),state.tmdbKey);if(enrich){Object.keys(enrich).forEach(function(k){if(enrich[k]&&(!updates[k]||!item[k]||k==='rating'||k==='trailer'))updates[k]=enrich[k];});}}catch(err){toast('TMDB : '+err.message);}}
  if(state.client!==client)return;
  state.detailCache[item.id]=updates;Object.assign(item,updates);
  if(state.selected===item&&state.view==='detail'){
    state.detailLoading=false;
    renderInPlace();
  }
}
function enrichHome(){
  if(state.demo||!state.client)return;
  var films=state.catalog.vod;
  var series=state.catalog.series;
  var featured=[films,series].map(function(items){
    return addedItems(items)[0]||Catalog.sorted(items,'date')[0]||items[0];
  }).filter(Boolean);
  var queue=Array.from(new Set(featured.concat(films.slice(0,14),series.slice(0,14))));
  var client=state.client;
  var index=0;var jobs=[0,1,2].map(async function(){while(state.client===client&&index<queue.length){var item=queue[index++];if(state.detailCache[item.id])continue;
    try{var d=await client.details(item);var info=d.info||d;
      var norm=item.type==='vod'?Catalog.film(Object.assign({},item,{stream_id:item.streamId,info:info})):Catalog.series(Object.assign({},item,{series_id:item.streamId,info:info}));
      if(norm.releaseDate)item.releaseDate=norm.releaseDate;if(norm.rating)item.rating=norm.rating;
      if(norm.cast&&!item.cast)item.cast=norm.cast;if(norm.director&&!item.director)item.director=norm.director;
      if(norm.image&&!item.image)item.image=norm.image;if(norm.backdrop&&!item.backdrop)item.backdrop=norm.backdrop;if(norm.plot&&!item.plot)item.plot=norm.plot;
    }catch(_e){}
    if(state.tmdbKey && (!item.releaseDate || !item.plot || !item.rating || !item.cast || !item.director || featured.indexOf(item)!==-1&&!item.backdrop)){
      try{var extra=await TMDB.enrich(item,state.tmdbKey);if(extra){
        ['releaseDate','plot','cast','castMembers','director','image','backdrop','trailer','genre'].forEach(function(k){if(!item[k]&&extra[k])item[k]=extra[k];});
        if(!item.rating && extra.rating)item.rating=extra.rating;
      }}catch(_e){}
    }
  }
  });
  Promise.all(jobs).then(function(){if(state.client===client&&state.view==='home'&&!state.playing){
    renderInPlace();
  }});
}
function loadAccounts(){
  var saved=getStore('accounts',null);
  var legacy=getStore('credentials',null);
  if(Array.isArray(saved))return saved;
  if(!legacy)return [];
  try{
    var client=new Xtream.Client(legacy.server,legacy.user,legacy.password);
    var accounts=[{server:client.server,user:client.user,password:client.password}];
    persistAccounts(accounts);
    return accounts;
  }catch(_e){return [];}
}
function persistAccounts(accounts){
  if(!setStore('accounts',accounts))return false;
  try{localStorage.removeItem(STORE+'credentials');}catch(_e){}
  return true;
}
var connectionRequest=0;
async function connectAccount(account,index,save){
  if(state.loading)return;
  var request=++connectionRequest;
  var field=document.getElementById('loginError');
  state.loading=true;
  if(field)field.textContent='Connexion au serveur…';
  else toast('Connexion au serveur…');
  try{
    var client=new Xtream.Client(account.server,account.user,account.password);
    if(location.protocol==='https:'&&new URL(client.server).protocol!=='https:'){
      throw new Error('Saisis l’adresse HTTPS de ton serveur Xtream.');
    }
    await client.authenticate();
    var catalog=await client.load();
    if(request!==connectionRequest)return;
    if(save){
      var accounts=state.accounts.slice();
      var duplicate=accounts.findIndex(function(existing,pos){
        return pos!==index&&existing.server===client.server&&existing.user===client.user;
      });
      if(duplicate>=0)throw new Error('Ce compte est déjà enregistré. Sélectionne-le pour le modifier.');
      if(index===-1)index=accounts.length;
      accounts[index]={server:client.server,user:client.user,password:client.password,profileId:accountKey(accounts[index])||JSON.stringify([client.server,client.user])};
      if(!persistAccounts(accounts))throw new Error('Impossible d’enregistrer le compte sur cet appareil.');
      state.accounts=accounts;
    }
    var stayInSettings=state.view==='settings'&&save;
    var activate=!stayInSettings||state.activeAccount===index;
    state.accountEditor=null;
    state.showAccountForm=false;
    if(activate){
      client.liveFormat=state.liveFormat;state.client=client;state.demo=false;
      state.activeAccount=index;state.catalog=catalog;state.detailCache={};
      state.viewing=readProfile('viewing',[]);state.preferences=readProfile('preferences',{});
      state.favorites=readProfile('favorites',[]);
      if(state.accounts.length===1)importFavorites();
      var legacy=state.accounts.length===1&&!getStore('liveHistoryMigrated',false);
      state.history=readProfile('history',legacy?getStore('history',[]):[]);
      state.watch=readProfile('watch',legacy?getStore('watch',{}):{});
      if(legacy){saveProfile('history',state.history);saveProfile('watch',state.watch);setStore('liveHistoryMigrated',true);}
    }
    navigate(stayInSettings?'settings':'home');
    if(save)toast('Compte enregistré.');
    else if(catalog.warnings.length)toast('Certaines entrées du catalogue sont indisponibles.');
    if(activate)enrichHome();
  }catch(error){
    if(request!==connectionRequest)return;
    if(field&&field.isConnected)field.textContent=error.message;
    else toast(error.message);
  }finally{if(request===connectionRequest)state.loading=false;}
}
function logout(){
  connectionRequest++;state.loading=false;
  stopPlayIfNeeded();state.client=null;state.activeAccount=null;state.accountEditor=null;
  state.showAccountForm=false;state.demo=false;state.liveGuide=false;state.guideOffset=0;state.liveFocusedChannel=null;state.detailCache={};state.viewing=[];state.preferences={};state.history=[];state.watch={};state.favorites=[];
  state.catalog={live:[],vod:[],series:[],categories:{live:[],vod:[],series:[]}};
  navigate('login');
}
function removeAccount(index){
  var accounts=state.accounts.filter(function(_account,pos){return pos!==index;});
  if(!persistAccounts(accounts)){toast('Impossible de supprimer le compte.');return;}
  var deleted=accountKey(state.accounts[index]);
  ['viewing','preferences','history','watch','favorites'].forEach(function(name){try{localStorage.removeItem(STORE+name+':'+deleted);}catch(_e){}});
  state.accounts=accounts;closeModal();
  if(index===state.activeAccount){logout();return;}
  if(state.activeAccount>index)state.activeAccount--;
  state.accountEditor=null;render();focusFirst();
}
function stopPlayIfNeeded(){if(state.playing)stopPlay();}
var refreshRequest=0;
async function refresh(){
  if(state.demo){toast('Catalogue de démonstration');return;}
  var client=state.client;
  if(!client||state.loading)return;
  var request=++refreshRequest;
  var connection=connectionRequest;
  var view=state.view;
  function isCurrent(){
    return request===refreshRequest&&connection===connectionRequest&&client===state.client&&view===state.view;
  }
  toast('Actualisation du catalogue…');
  try{
    var catalog=await client.load();
    if(!isCurrent())return;
    state.catalog=catalog;state.detailCache={};
    navigate('home');enrichHome();
    if(catalog.warnings.length)toast('Certaines entrées du catalogue sont indisponibles.');
  }catch(error){
    if(isCurrent())toast(error.message);
  }
}
async function playSelection(item,element){
  if(!item)return;
  if(item.type!=='series')return requestPlayback(item,null,element);
  if(state.detailLoading){
    toast('Chargement des épisodes…');
    await state.detailRequest;
    if(state.view!=='detail'||state.selected!==item||state.playing)return;
  }
  var next=Viewing.forSeries(state.viewing,item,state.activeSeason);
  if(!next){toast('Aucun épisode disponible.');return;}
  return requestPlayback(item,next.episode,element.isConnected?element:document.activeElement);
}
function clickAction(action,el){var item=findItem(el.dataset.id);
  if(action==='nav')return navigate(el.dataset.view);
  if(action==='searchPerson')return openPersonSearch(el);
  if(action==='listType'||action==='listSort'){
    state.preferences[action]=el.dataset.filter;
    state.limit=90;
    saveProfile('preferences',state.preferences);
    renderInPlace(el);
    return;
  }
  if(state.view==='replay'&&(action==='channelSearch'||action==='clearChannelSearch')){
    state.channelSearch=action==='clearChannelSearch'?'':document.getElementById('channelSearchField').value.trim();
    state.limit=90;
    render();
    var result=root.querySelector('.live-grid [data-focusable]');
    (result||document.getElementById('channelSearchField')).focus();
    return;
  }
  if(action==='replayChannel')return openReplayChannel(item,navigationSnapshot(el));
  if(action==='replayBack')return closeReplayChannel();
  if(action==='replayRetry')return openReplayChannel(state.replay.channel,state.replay.origin);
  if(action==='replayDate'){
    state.replay.dateOrigin=navigationSnapshot(el);
    state.replay.day=Number(el.dataset.day);
    render();
    root.querySelector('[data-action="replayPlay"]').focus();
    return;
  }
  if(action==='searchReplay'||action==='clearReplaySearch'){
    var selection=state.replay;
    selection.query=action==='searchReplay'?document.getElementById('replaySearchField').value.trim():'';
    var normalize=function(value){return value.toLocaleLowerCase('fr').normalize('NFD').replace(/[̀-ͯ]/g,'');};
    var query=normalize(selection.query);
    selection.results=[];
    if(query)selection.days.forEach(function(programmes){
      programmes.forEach(function(programme){
        if(normalize(programme.title).indexOf(query)!==-1)selection.results.push(programme);
      });
    });
    render();
    (root.querySelector('[data-action="replayPlay"]')||document.getElementById('replaySearchField')).focus();
    return;
  }
  if(action==='replayPlay'){
    var channel=state.replay.channel;
    var programmes=state.replay.query?state.replay.results:state.replay.days.get(state.replay.day);
    var programme=programmes[Number(el.dataset.index)];
    if(programme)return requestPlayback(replayItem(channel,programme),null,el);
    return;
  }
  if(action==='category'){
    state.category=el.dataset.category;state.limit=90;state.guideOffset=0;state.guideDay=0;rememberView();
    if(state.view==='vod'||state.view==='series'||state.view==='live'||state.view==='replay'){
      var selection=navigationSnapshot(el);
      selection.scroll=0;
      Object.keys(selection.horizontal).forEach(function(key){
        if(key.indexOf('rail-row')===0)delete selection.horizontal[key];
      });
      render();restoreNavigation(selection,true);
      return;
    }
    renderInPlace(el);return;
  }
  if(action==='sort'||action==='searchType'){
    state.filter=el.dataset.filter;state.limit=90;
    if(action!=='searchType')rememberView();
    renderInPlace(el);return;
  }
  if(action==='autoplay'){
    state.preferences.autoplay=state.preferences.autoplay===false;
    saveProfile('preferences',state.preferences);
    renderInPlace(el);return;
  }
  if(action==='quality'){state.quality=el.dataset.quality;state.category='all';state.limit=90;state.guideOffset=0;render();focusRelevant('quality',state.quality);return;}
  if(action==='demo'){logout();state.demo=true;state.client=null;state.catalog=JSON.parse(JSON.stringify(Catalog.demo));navigate('home');toast('Démonstration : aucune vidéo incluse.');return;}
  if(action==='toggleGuide'){
    state.liveGuide=!state.liveGuide;state.guideOffset=0;state.guideDay=0;renderInPlace(el);
    scrollGuideToNow(root.querySelector('.guide-viewport'));
    return;
  }
  if(action==='guideDay'||action==='guideNow'){
    state.guideDay=action==='guideNow'?0:Number(el.dataset.day);
    render();
    var viewport=root.querySelector('.guide-viewport');
    var selected=state.guideStation&&root.querySelector('.guide-station[data-id="'+CSS.escape(state.guideStation)+'"]');
    var target=selected||root.querySelector('.guide-row .guide-station');
    if(target){
      target.focus({preventScroll:true});
      target.scrollIntoView({block:'nearest',inline:'nearest'});
    }
    if(action==='guideNow')scrollGuideToNow(viewport);
    return;
  }
  if(action==='guidePage'){
    state.guideOffset=Math.max(0,state.guideOffset+Number(el.dataset.step)*12);
    render();
    var first=root.querySelector('.guide-row .guide-station');
    if(first)first.focus();
    return;
  }
  if(action==='guideProgramme'){
    if(!item)return;
    var start=Number(el.dataset.start),end=Number(el.dataset.end);
    var title=el.querySelector('strong').textContent;
    var programme=guideSelection(el);
    var status=guideProgrammeStatus(start,end,programme.archiveStart,Date.now());
    var record=status==='replay'&&Viewing.entry(state.viewing,replayItem(item,programme),null);
    var replayLabel=record&&!record.complete?'Reprendre à '+formatTime(record.position):'Revoir';
    var dayLabel=new Intl.DateTimeFormat('fr-FR',{weekday:'long',day:'numeric',month:'long'}).format(start);
    el.focus({preventScroll:true});
    modal(title,'<p>'+txt(item.name)+' · '+txt(dayLabel)+' · '+guideClock.format(start)+' – '+guideClock.format(end)+'</p>'+
      (programme.description?'<p>'+txt(programme.description)+'</p>':'')+
      (status==='replay'?
        '<button class="button primary" data-focusable data-action="guideReplay" data-id="'+e(item.id)+'">'+txt(replayLabel)+'</button>':
        status==='ended'?'<p>Replay indisponible.</p>':
          '<button class="button primary" data-focusable data-action="guideWatch" data-id="'+e(item.id)+'">'+
          (status==='upcoming'?'Regarder ce qui passe maintenant':'Regarder en direct')+'</button>'));
    return;
  }
  if(action==='guideReplay'){
    var source=previousFocus;
    if(!item||!source||!source.dataset.archiveStart)return;
    var programme=guideSelection(source);
    closeModal();
    return requestPlayback(replayItem(item,programme),null,source);
  }
  if(action==='guideWatch'){
    var origin=previousFocus;
    closeModal();return openItem(item,origin);
  }
  if(action==='quickFavorite'){
    favorite(item,true);
    closeModal();quickChannels();return;
  }
  if(action==='quickChannel'){
    closeModal();
    if(item&&state.playing!==item)startPlay(item);
    return;
  }
  if(action==='open')return openItem(item,el);
  if(action==='resume'){
    if(item)return resumeFromRail(item,el);
    if(el.dataset.id.indexOf('replay:')===0)return resumeReplay(el);
    return;
  }
  if(action==='resumeCardSeries'||action==='resumeCardHide'){
    var card=previousFocus;
    if(!card||card.dataset.action!=='resume')return;
    if(action==='resumeCardSeries'){
      var series=findItem(card.dataset.id);
      if(!series||series.type!=='series')return;
      closeModal();
      return openItem(series,card,card.dataset.season);
    }
    if(!setResumeHidden(card.dataset.id,true)){toast('Impossible d’enregistrer ce retrait.');return;}
    var neighbor=card.nextElementSibling||card.previousElementSibling;
    closeModal();
    renderInPlace(neighbor);
    toast('Retiré de Reprendre la lecture.');
    return;
  }
  if(action==='favorite')return favorite(item);
  if(action==='importFavorites'){
    if(importFavorites()){renderInPlace();toast('Anciens favoris importés dans ce compte.');}
    else toast('Impossible d’importer les favoris.');
    return;
  }
  if(action==='confirmResume'||action==='confirmRestart'){
    var choice=state.playbackChoice;
    if(!choice)return;
    closeModal();
    if(action==='confirmRestart')discardViewingEntry(choice.progress);
    return startPlay(choice.item,choice.episode,null,choice.origin);
  }
  if(action==='progressOptions'||action==='restartProgress'||action==='removeProgress'){
    if(!item||item.type!=='vod')return;
    var progress=Viewing.entry(state.viewing,item,null);
    if(!progress)return;
    if(action==='progressOptions'){
      var attributes=' data-id="'+e(item.id)+'"';
      return modal('Options de reprise','<p>'+txt(item.name)+'</p>'+
        '<button class="button primary" data-focusable data-action="restartProgress"'+attributes+'>Recommencer</button>'+
        '<button class="button quiet" data-focusable data-action="removeProgress"'+attributes+'>Retirer de la liste</button>');
    }
    closeModal();
    discardViewingEntry(progress);
    var focus=root.querySelector('.detail-actions [data-action="play"]');
    if(action==='restartProgress')return startPlay(item,null,focus);
    renderInPlace(focus);
    toast('Retiré de Reprendre la lecture.');
    return;
  }
  if(action==='play')return playSelection(item,el);
  if(action==='season'){
    state.activeSeason=el.dataset.season;
    var seasons=state.preferences.seasons||(state.preferences.seasons={});
    seasons[state.selected.id]=state.activeSeason;
    saveProfile('preferences',state.preferences);
    renderInPlace(el);
    return;
  }
  if(action==='episode'){var list=state.selected.episodes[state.activeSeason]||[];var ep=list.find(function(x){return String(x.id)===String(el.dataset.episode);});return requestPlayback(state.selected,ep,el);}
  if(action==='trailer')return showTrailer(item);
  if(action==='openTrailer')return launchTrailer(el.dataset.url);
  if(action==='back')return backFromDetail();
  if(action==='logout')return logout();
  if(action.indexOf('account')===0){
    if(state.loading)return;
    var index=Number(el.dataset.account);
    if(action==='accountOpen')return connectAccount(state.accounts[index],index,false);
    if(action==='accountRemove')return modal('Supprimer ce compte ?', '<p>Les identifiants seront effacés de cette télévision.</p><button data-focusable class="button quiet" data-action="confirmAccountRemove" data-account="'+index+'">Supprimer le compte</button>',true);
    state.showAccountForm=action==='accountAdd';
    state.accountEditor=action==='accountEdit'?index:action==='accountAdd'?-1:null;
    render();
    if(document.getElementById('server'))document.getElementById('server').focus();
    else focusFirst();
    return;
  }
  if(action==='confirmAccountRemove')return removeAccount(Number(el.dataset.account));
  if(action==='refresh')return refresh();
  if(action==='more'){state.limit+=90;renderInPlace(el);return;}
  if(action==='searchGo'){searchPeople();render();var sr=document.getElementById('searchField');if(sr)sr.focus();return;}
  if(action==='saveTmdb'){state.tmdbKey=document.getElementById('tmdbField').value.trim();state.liveFormat=document.getElementById('liveFormat').value;setStore('tmdbKey',state.tmdbKey);setStore('liveFormat',state.liveFormat);if(state.client)state.client.liveFormat=state.liveFormat;state.detailCache={};toast('Réglages enregistrés.');enrichHome();return;}
  if(action==='clearHistory'){state.history=[];state.watch={};if(profileStore('history')){saveProfile('history',[]);saveProfile('watch',{});}else{setStore('history',[]);setStore('watch',{});}toast('Historique effacé.');return;}
  if(action==='exit'){if(window.tizen&&tizen.application)try{tizen.application.getCurrentApplication().exit();}catch(_e){toast('Fermeture indisponible.');}else{closeModal();toast('Quitter avec la touche Retour du navigateur.');}return;}
  if(action==='nextEpisode')return playNext();
  if(action==='audioSelect'){
    var audio=Number(el.dataset.track);
    var selected=player.selectAudio(audio);
    if(selected){
      state.audioTrack=audio;rememberTrack('audio',audio);closeModal();
      if(selected==='pending')toast('La piste audio sera appliquée à la reprise.');
    }
    else toast('Cette piste ne peut pas être sélectionnée.');
    return;
  }
  if(action==='subtitleSelect'){
    var track=el.dataset.track===''?null:Number(el.dataset.track);
    if(player.selectSubtitle(track)){
      state.subtitleTrack=track;rememberTrack('subtitle',track);showCaption();closeModal();
    }else toast('Cette piste ne peut pas être sélectionnée.');
    return;
  }
  if(action==='closeModal')return closeModal();
}
root.addEventListener('keydown',function(evt){if(evt.target.id==='searchField'&&evt.key==='Enter'){evt.preventDefault();searchPeople();render();var b=root.querySelector('[data-action="searchGo"]');if(b)b.focus();}});
root.addEventListener('submit',function(evt){if(evt.target.id==='replaySearch'){evt.preventDefault();clickAction('searchReplay',evt.target.querySelector('button'));return;}if(evt.target.id==='channelSearch'){evt.preventDefault();clickAction('channelSearch',evt.target.querySelector('button'));return;}if(evt.target.id==='loginForm'){evt.preventDefault();var form=evt.target;connectAccount({server:form.elements.server.value,user:form.elements.user.value,password:form.elements.password.value},state.accountEditor===null?-1:state.accountEditor,true);}});
root.addEventListener('error',function(evt){
  var target=evt.target;
  if(!target.matches)return;
  if(target.matches('.poster img')){
    if(target.dataset.imageFallback&&target.getAttribute('src')!==target.dataset.imageFallback){
      var fallback=target.dataset.imageFallback;
      delete target.dataset.imageFallback;
      target.src=fallback;
      return;
    }
    target.parentElement.classList.add('no-image');
    target.remove();
  }else if(target.matches('.cast-portrait img')){
    var portrait=target.parentElement;
    target.remove();
    if(portrait&&target.dataset.source!=='tvmaze')fillCastPortrait(portrait);
  }else if(target.matches('.episode-thumb img,.detail-panorama'))target.remove();
},true);
root.addEventListener('click',function(evt){var btn=evt.target.closest('[data-action]');if(btn)clickAction(btn.dataset.action,btn);});
var catalogBannerTimer;
var catalogBannerDetails=new WeakMap();
function hideCatalogBanner(){
  clearTimeout(catalogBannerTimer);
  var banner=document.getElementById('catalogFocusBanner');
  if(!banner||banner.hidden)return;
  var feature=banner.parentElement;
  if(!feature.classList.contains('catalog-feature-category'))banner.hidden=true;
  banner.catalogRequest=null;
  feature.classList.remove('catalog-feature-active');
  document.getElementById('scroller').classList.remove('browsing-catalog');
}
function showCatalogBanner(element,initial){
  var banner=document.getElementById('catalogFocusBanner');
  if(!banner||!element.closest('.library-content'))return;
  var item=findItem(element.dataset.id);
  if(!item||(item.type!=='vod'&&item.type!=='series'))return;
  clearTimeout(catalogBannerTimer);
  var selection={};
  banner.catalogRequest=selection;
  function stillFocused(){
    return banner.isConnected&&banner.catalogRequest===selection&&(initial||document.activeElement===element)&&
      !state.playing&&document.getElementById('overlay').hidden;
  }
  function display(metadata){
    if(!stillFocused())return;
    var panorama=uri(metadata.backdrop||item.backdrop);
    var poster=uri(metadata.image||item.image);
    var image=panorama||poster;
    var duration=metadata.duration||item.duration;
    var summary=metadata.plot||item.plot;
    var release=metadata.releaseDate||item.releaseDate;
    var rating=Number(metadata.rating||item.rating);
    var genre=metadata.genre||item.genre;
    var info=[release&&String(release).slice(0,4),duration,genre].filter(Boolean).map(function(value){return '<span>'+txt(value)+'</span>';});
    var note=ratingLabel(rating);
    if(note)info.push(note);
    banner.innerHTML=(image?'<img class="hero-art'+(panorama?'':' catalog-focus-poster')+'" src="'+image+'" alt="">':'')+
      '<div class="hero-copy"><h2>'+txt(item.name)+'</h2>'+
      (info.length?'<div class="meta">'+info.join('')+'</div>':'')+
      (summary?'<p>'+txt(shortText(summary,290))+'</p>':'')+'</div>';
    banner.classList.toggle('has-photo',!!image);
    var artwork=banner.querySelector('img');
    if(artwork)artwork.onerror=function(){
      if(poster&&image!==poster){image=poster;artwork.classList.add('catalog-focus-poster');artwork.src=metadata.image||item.image;}
      else{artwork.remove();banner.classList.remove('has-photo');}
    };
    banner.hidden=false;
    if(initial)return;
    var feature=banner.parentElement;
    feature.classList.add('catalog-feature-active');
    var scroller=document.getElementById('scroller');
    scroller.style.setProperty('--catalog-feature-height',feature.offsetHeight+'px');
    scroller.classList.add('browsing-catalog');
  }
  display(item);
  var client=state.client;
  if(!client||(item.backdrop&&item.plot&&item.duration))return;
  catalogBannerTimer=setTimeout(function(){
    if(!stillFocused()||state.client!==client)return;
    var request=catalogBannerDetails.get(item);
    if(!request){
      request=client.details(item).catch(function(){return {};}).then(async function(details){
        var info=details.info||details;
        var fields=Object.assign({},item,{info:info});
        var metadata=item.type==='vod'?Catalog.film(fields):Catalog.series(fields);
        if(state.client===client)display(metadata);
        var apiKey=state.tmdbKey;
        if(!apiKey||state.client!==client||((metadata.backdrop||item.backdrop)&&(metadata.plot||item.plot)))return metadata;
        var taggedYear=item.name.match(/\b(?:4K|UHD|FHD|HD|HDR10?|1080P|2160P)\s+((?:19|20)\d{2})$/i);
        var lookup=Object.assign({},item,{
          name:taggedYear?item.name.slice(0,-taggedYear[1].length).trim():item.name,
          releaseDate:metadata.releaseDate||item.releaseDate||(taggedYear?taggedYear[1]:''),
          tmdbId:(details.movie_data&&details.movie_data.tmdb_id)||metadata.tmdbId||item.tmdbId
        });
        try{
          var extra=await TMDB.enrich(lookup,apiKey);
          if(extra){
            ['backdrop','image','plot','releaseDate','rating','genre'].forEach(function(field){
              if(!metadata[field]&&!item[field]&&extra[field])metadata[field]=extra[field];
            });
          }
        }catch(_error){}
        return metadata;
      });
      catalogBannerDetails.set(item,request);
      request.catch(function(){catalogBannerDetails.delete(item);});
    }
    request.then(function(metadata){if(state.client===client)display(metadata);},function(){});
  },220);
}
root.addEventListener('focusout',function(evt){
  if(evt.target.matches('.rail-card'))hideCatalogBanner();
});
root.addEventListener('focusin',function(evt){
  if(evt.target.matches('.rail-card'))showCatalogBanner(evt.target);
  var guideRow=evt.target.closest('.guide-row');
  if(guideRow)state.guideStation=guideRow.dataset.id;
  if(evt.target.matches('.live-grid .channel-card'))state.liveFocusedChannel=evt.target.dataset.id;
});
root.addEventListener('input',function(evt){if(evt.target.id==='searchField'){clearPersonLookup();state.search=evt.target.value;state.searchRole='';}});
document.getElementById('overlay').addEventListener('click',function(evt){var b=evt.target.closest('[data-action]');if(b)clickAction(b.dataset.action,b);});
function moveMenuVertically(element,direction,focusable){
  var page=root.querySelector('.page');
  var menu=root.querySelector('.topbar');
  if(!page||!menu||state.view==='detail'||(!page.contains(element)&&!menu.contains(element)))return false;
  var activeTab=menu.querySelector('[data-view="'+CSS.escape(state.view)+'"]');
  var sidebar=page.querySelector('.library-side,.live-channel-sidebar');
  var column=sidebar&&page.querySelector('.live-content,.library-content');
  if(column&&sidebar.getBoundingClientRect().right>column.getBoundingClientRect().left+1)sidebar=null;
  var scope=sidebar&&sidebar.contains(element)?sidebar:page;
  var panels=Array.from(page.querySelectorAll('.settings-layout > .settings-panel'));
  if(panels.length>1&&Math.abs(panels[0].getBoundingClientRect().top-panels[1].getBoundingClientRect().top)<12){
    scope=element.closest('.settings-panel')||panels[panels.length-1];
  }

  var positions=focusable.filter(function(button){
    return scope.contains(button)&&(scope===sidebar||!sidebar||!sidebar.contains(button));
  }).map(function(button){
    var anchor=button.closest('.hero,.guide-row,.rail-row,.filter-buttons,.guide-days,.channel-search');
    var top=(anchor||button).getBoundingClientRect().top;
    var feature=anchor&&anchor.closest('.catalog-feature-active');
    if(feature)top+=feature.previousElementSibling.getBoundingClientRect().top-feature.getBoundingClientRect().top;
    return {button:button,top:top};
  }).sort(function(a,b){return a.top-b.top;});

  var rows=[[activeTab]];
  var rowTop=-Infinity;
  positions.forEach(function(position){
    if(position.top-rowTop>10){rows.push([]);rowTop=position.top;}
    rows[rows.length-1].push(position.button);
  });
  var current=menu.contains(element)?0:rows.findIndex(function(row){return row.indexOf(element)!==-1;});
  if(current<0)return false;
  var candidates=rows[current+direction];
  if(!candidates)return true;

  var featured=candidates.filter(function(button){return button.matches('.hero .primary');});
  if(featured.length)candidates=featured;
  var bounds=element.getBoundingClientRect();
  var center=bounds.left+bounds.width/2;
  var next=candidates[0],distance=Infinity;
  if(element.matches('.live-guide-banner')&&direction>0){
    var previous=candidates.find(function(button){return button.dataset.id===state.liveFocusedChannel;});
    candidates=[previous||candidates[0]];
  }
  candidates.forEach(function(button){
    var box=button.getBoundingClientRect();
    var delta=Math.abs(box.left+box.width/2-center);
    if(delta<distance){distance=delta;next=button;}
  });
  next.focus({preventScroll:true});
  if(next===activeTab||next.matches('.live-guide-banner')&&direction<0){
    document.getElementById('scroller').scrollTop=0;
  }else{
    var hero=next.closest('.hero');
    (hero||next).scrollIntoView({block:'nearest',inline:'nearest'});
    if(hero)next.scrollIntoView({block:'nearest',inline:'nearest'});
  }
  return true;
}
function keyDirection(key){var dir={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]}[key];if(!dir)return;
  var el=document.activeElement, scope=document.getElementById('overlay').hidden?root:document.getElementById('overlay'), all=Array.from(scope.querySelectorAll('[data-focusable]')).filter(function(n){return !n.disabled&&n.getClientRects().length>0&&n.offsetParent!==null;});
  if(scope===root&&el&&el.dataset){
    if(dir[1]&&moveMenuVertically(el,dir[1],all))return;
    var next=null;
    if(key==='ArrowRight'&&el.matches('.guide-row .guide-station')){
      var lane=el.closest('.guide-row');
      next=lane.querySelector('.guide-on-air')||lane.querySelector('.guide-programme');
    }
    if(key==='ArrowLeft'&&el.matches('.guide-programme:first-child'))next=el.closest('.guide-row').querySelector('.guide-station');
    if(key==='ArrowDown'&&el.dataset.action==='season')next=root.querySelector('.episode-list [data-action="episode"]');
    if(dir[1]&&el.matches('.episode-list .episode-row')){
      next=dir[1]<0?el.previousElementSibling||root.querySelector('.season-tabs [aria-pressed="true"]'):
        el.nextElementSibling||root.querySelector('.series-detail .rail-row .rail-card');
      if(!next)return;
    }
    if(key==='ArrowRight'&&el.closest('.library-categories'))next=root.querySelector('.library-content [data-action="open"],.library-content [data-action="sort"],.replay-channels [data-action="replayChannel"]');
    if(next){next.focus({preventScroll:true});next.scrollIntoView({block:'nearest',inline:'nearest'});return;}
  }
  if(!all.length)return;if(!el||all.indexOf(el)<0){all[0].focus();return;}
  var r=el.getBoundingClientRect(),cx=r.left+r.width/2,cy=r.top+r.height/2;var best=null,bestScore=Infinity;
  all.forEach(function(n){if(n===el)return;var b=n.getBoundingClientRect(),dx=b.left+b.width/2-cx,dy=b.top+b.height/2-cy;
    var forward=dx*dir[0]+dy*dir[1],side=Math.abs(dx*dir[1]-dy*dir[0]);if(forward<3)return;
    var score=forward+side*2.7;if(score<bestScore){bestScore=score;best=n;}
  });
  if(best){best.focus({preventScroll:true});best.scrollIntoView({block:'nearest',inline:'nearest'});}
}
function backFromDetail(){
  var origin=state.detailOrigin;
  if(!origin)return navigate(state.from||'home');
  if(origin.parent){
    var parent=origin.parent;
    state.selected=parent.item;state.activeSeason=parent.season;state.detailOrigin=parent.origin;
    state.detailRequest=parent.request;state.detailLoading=parent.loading&&!state.detailCache[parent.item.id];
    render();restoreNavigation(origin.navigation,true);return;
  }
  state.view=state.from;
  state.category=origin.category;state.search=origin.search;state.searchRole=origin.searchRole;state.filter=origin.filter;state.limit=origin.limit;
  render();restoreNavigation(origin.navigation,true);
}
function doBack(){var overlay=document.getElementById('overlay');if(!overlay.hidden){closeModal();return;}if(!document.getElementById('videoLayer').hidden){
  if(state.seekPreview!==null){state.seekPreview=null;seekJump=null;updateVideoControls();revealVideo('timeline');}
  else stopPlay();
  return;
}
  if(state.view==='login'&&state.showAccountForm&&state.accounts.length&&!state.loading){state.showAccountForm=false;render();focusFirst();return;}
  if(state.view==='replay'&&state.replay)return closeReplayChannel();
  if(state.view==='live'&&state.liveGuide){
    state.liveGuide=false;state.guideOffset=0;render();
    root.querySelector('.live-guide-banner').focus();
    return;
  }
  if(state.view==='detail')return backFromDetail();
  if(state.view==='search'&&state.personSearchOrigin)return backFromPersonSearch();
  if(state.view!=='home'&&state.view!=='login')return navigate('home');
  if(state.view==='home'){modal('Quitter TOM IPTV ?', '<p>Appuie sur le bouton Quitter pour fermer l’application.</p><button data-focusable class="button quiet" data-action="exit">Quitter l’application</button>');}
}
var resumeKeyPress=null;
function cancelResumePress(){
  if(!resumeKeyPress)return;
  clearTimeout(resumeKeyPress.timer);
  resumeKeyPress.consumed=true;
}
window.addEventListener('blur',function(){cancelResumePress();resumeKeyPress=null;});
document.addEventListener('keyup',function(evt){
  if((evt.key!=='Enter'&&evt.keyCode!==13)||!resumeKeyPress)return;
  evt.preventDefault();
  var press=resumeKeyPress;
  resumeKeyPress=null;
  clearTimeout(press.timer);
  if(!press.consumed&&document.activeElement===press.card&&press.card.isConnected)press.card.click();
});
document.addEventListener('keydown',function(evt){var key=evt.key,code=evt.keyCode;
  var ok=key==='Enter'||code===13;
  if(resumeKeyPress){
    if(ok){evt.preventDefault();return;}
    cancelResumePress();
  }
  if(key==='Escape'||key==='BrowserBack'||key==='Back'||code===10009||code===461){evt.preventDefault();doBack();return;}
  var layer=document.getElementById('videoLayer');
  if(!layer.hidden&&document.getElementById('overlay').hidden){
    var live=state.playing&&state.playing.type==='live';
    var shade=document.getElementById('videoShade');
    var focused=document.activeElement;
    var action=focused&&focused.dataset&&focused.dataset.videoAction;
    if(state.videoError){
      if(key==='Enter'||code===13){
        evt.preventDefault();
        if(!evt.repeat)videoAction(action==='return'||videoButton('retry').hidden?'return':'retry');
      }else if(key==='ArrowLeft'||key==='ArrowRight'){
        evt.preventDefault();
        revealVideo(key==='ArrowRight'||videoButton('retry').hidden?'return':'retry');
      }
      return;
    }
    if(key==='MediaStop'||code===413){evt.preventDefault();stopPlay();return;}
    if(key==='MediaPlayPause'||code===10252){evt.preventDefault();videoAction('toggle');return;}
    if(key==='MediaPlay'||code===415){evt.preventDefault();if(!player.playing)videoAction('toggle');else revealVideo();return;}
    if(key==='MediaPause'||code===19){evt.preventDefault();if(player.playing)videoAction('toggle');else revealVideo();return;}
    if(key==='MediaFastForward'||code===417){evt.preventDefault();if(!live)videoAction('forward');return;}
    if(key==='MediaRewind'||code===412){evt.preventDefault();if(!live)videoAction('rewind');return;}
    if(key==='Enter'||code===13){
      evt.preventDefault();
      if(live){if(!evt.repeat)quickChannels();}
      else if(shade.hidden||!action)revealVideo('toggle');
      else videoAction(action);
      return;
    }
    if(key==='ArrowLeft'||key==='ArrowRight'){
      evt.preventDefault();
      var delta=key==='ArrowRight'?1:-1;
      if(live)zap(delta);
      else if(shade.hidden||!action)revealVideo('toggle');
      else if(action==='timeline'){
        var timeline=player.timeline();
        if(timeline&&Number.isFinite(timeline.duration)&&timeline.duration>0){
          var offset=state.replayOffset;
          var point=state.seekPreview===null?timeline.current+offset:state.seekPreview;
          state.seekPreview=Math.max(offset,Math.min(timeline.duration+offset,point+delta*Math.max(30000,timeline.duration/100)));
          updateVideoControls();revealVideo();
        }
      }else {
        var actions=['rewind','toggle','forward','subtitles','audio','close'];
        revealVideo(actions[Math.max(0,Math.min(actions.length-1,actions.indexOf(action)+delta))]);
      }
      return;
    }
    if(key==='ArrowUp'||key==='ArrowDown'){
      evt.preventDefault();
      if(live){if(key==='ArrowUp'&&!evt.repeat)quickChannels();else revealVideo();}
      else if(key==='ArrowUp'&&!videoButton('timeline').disabled)revealVideo('timeline');
      else{
        state.seekPreview=null;seekJump=null;updateVideoControls();revealVideo('toggle');
      }
    }
    return;
  }
  if(ok&&!evt.defaultPrevented&&document.activeElement.tagName==='BUTTON'){
    evt.preventDefault();
    if(evt.repeat)return;
    var button=document.activeElement;
    if(button.dataset.action!=='resume'||!root.contains(button)){button.click();return;}
    var press={card:button,consumed:false};
    resumeKeyPress=press;
    press.timer=setTimeout(function(){
      press.consumed=true;
      if(button.isConnected&&document.activeElement===button&&document.getElementById('overlay').hidden)resumeCardOptions(button);
    },600);
    return;
  }
  if(!document.getElementById('overlay').hidden){if(key.indexOf('Arrow')===0){evt.preventDefault();keyDirection(key);}return;}
  var focus=document.activeElement,isText=focus && /^(INPUT|TEXTAREA|SELECT)$/.test(focus.tagName);
  if(key.indexOf('Arrow')===0){if(isText&&(key==='ArrowLeft'||key==='ArrowRight'))return;evt.preventDefault();keyDirection(key);}
});
try{if(window.tizen&&tizen.tvinputdevice){['MediaPlay','MediaPause','MediaPlayPause','MediaStop','MediaFastForward','MediaRewind'].forEach(function(k){try{tizen.tvinputdevice.registerKey(k);}catch(_e){}});}}catch(_e){}
render();focusFirst();
if(state.accounts.length===1)connectAccount(state.accounts[0],0,false);
})();
