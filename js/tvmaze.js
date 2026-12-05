(function(global){
  'use strict';
  var portraits=new Map();
  var retryAfter=0;
  function normalize(name){
    return String(name||'').trim().normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLocaleLowerCase('fr').replace(/\s+/g,' ');
  }
  function portrait(name){
    var key=normalize(name);
    if(!key||Date.now()<retryAfter)return Promise.resolve('');
    var cached=portraits.get(key);
    if(cached&&cached.until>Date.now())return cached.promise;
    var entry={until:Date.now()+3600000};
    entry.promise=(async function(){
      var controller=new AbortController();
      var timer=setTimeout(function(){controller.abort();},4000);
      try{
        var response=await fetch('https://api.tvmaze.com/search/people?q='+encodeURIComponent(name),{signal:controller.signal});
        if(response.status===429)retryAfter=Date.now()+10000;
        if(!response.ok)throw new Error('TVmaze '+response.status);
        var rows=await response.json();
        var exact=Array.isArray(rows)?rows.map(function(row){return row&&row.person;}).filter(function(person){
          return person&&normalize(person.name)===key;
        }):[];
        var image=exact.length===1&&exact[0].image;
        var url=image&&(image.medium||image.original);
        return typeof url==='string'&&/^https:\/\/static\.tvmaze\.com\/uploads\/images\//.test(url)?url:'';
      }catch(_error){
        entry.until=Date.now()+10000;
        return '';
      }finally{clearTimeout(timer);}
    })();
    if(portraits.size>=180)portraits.delete(portraits.keys().next().value);
    portraits.set(key,entry);
    return entry.promise;
  }
  global.TVMaze={portrait:portrait};
})(window);
