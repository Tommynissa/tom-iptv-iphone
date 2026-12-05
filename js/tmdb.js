/* Optional TMDB metadata enrichment. User-provided API key only; never embedded. */
(function(global){
  'use strict';
  function normalize(value){
    return String(value||'').toLocaleLowerCase('fr').normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/[^\p{L}\p{N}]+/gu,' ').trim();
  }
  function cleanTitle(value){
    var original=String(value||'').trim();
    var title=original.replace(/^\s*(?:\[|\|)?(?:FR|FRA|VOSTFR|MULTI|EN|US|UK)(?:\]|\|\s*[:|-]?|\s*[:|]-?)\s*/i,'').trim();
    var tags='MULTI|VOSTFR|VOST|TRUEFRENCH|FRENCH|VFQ|VFF|VF|VO|FR|4K|UHD|FHD|HD|SD|\\d{3,4}P|HDR10?\\+?|HEVC|X26[45]';
    var suffix=new RegExp('(?:\\s*[(\\[]\\s*(?:'+tags+'|(?:19|20)\\d{2})\\s*[)\\]]|\\s+(?:'+tags+'))+$','i');
    return title.replace(suffix,'').replace(/[|–—-]+$/,'').trim()||original;
  }
  async function query(path,apiKey,params,signal){
    var args=new URLSearchParams(Object.assign({api_key:apiKey,language:'fr-FR'},params||{}));
    var response=await fetch('https://api.themoviedb.org/3'+path+'?'+args.toString(),{signal:signal});
    if(!response.ok)throw new Error('TMDB '+response.status);
    return response.json();
  }
  async function enrich(item, apiKey){
    if(!apiKey || item.type==='live')return null;
    var kind=item.type==='vod'?'movie':'tv';
    var id=String(item.tmdbId||'');
    var detail;
    var params={append_to_response:'credits,videos'};
    if(/^[1-9]\d*$/.test(id)){
      try{detail=await query('/'+kind+'/'+id,apiKey,params);}catch(error){if(error.message!=='TMDB 404')throw error;}
    }
    if(!detail){
      var title=cleanTitle(item.name);
      var titleKey=kind==='movie'?'title':'name';
      var originalKey='original_'+titleKey;
      var year=String(item.releaseDate||'').match(/^\d{4}/);
      var list=await query('/search/'+kind,apiKey,{query:title});
      var results=Array.isArray(list.results)?list.results:[];
      var matches=results.filter(function(result){return [result[titleKey],result[originalKey]].some(function(name){return normalize(name)===normalize(title);});});
      var chosen=matches.find(function(result){
        return year&&String(result.release_date||result.first_air_date||'').slice(0,4)===year[0];
      })||matches[0];
      if(!chosen)return null;
      detail=await query('/'+kind+'/'+chosen.id,apiKey,params);
    }
    var trailers=(detail.videos && detail.videos.results || []).filter(function(x){return x.site==='YouTube' && (x.type==='Trailer'||x.type==='Teaser');});
    var credits=detail.credits&&Array.isArray(detail.credits.cast)?detail.credits.cast:[];
    var castMembers=credits.filter(function(person){return person&&person.name;}).slice(0,6).map(function(person){
      return {
        name:person.name,
        character:person.character||'',
        portrait:person.profile_path?'https://image.tmdb.org/t/p/w185'+person.profile_path:''
      };
    });
    var cast=credits.filter(function(person){return person&&person.name;}).map(function(person){return person.name;}).join(', ');
    var crew=detail.credits&&Array.isArray(detail.credits.crew)?detail.credits.crew:[];
    var directors=crew.filter(function(person){return person&&person.job==='Director'&&person.name;})
      .map(function(person){return person.name;});
    var director=Array.from(new Set(directors)).join(', ');
    return {plot:detail.overview||'',cast:cast,castMembers:castMembers,director:director,rating:Number(detail.vote_average)||0,ratingVotes:Number(detail.vote_count)||0,
      releaseDate:detail.release_date||detail.first_air_date||'',image:detail.poster_path?'https://image.tmdb.org/t/p/w500'+detail.poster_path:'',
      backdrop:detail.backdrop_path?'https://image.tmdb.org/t/p/w1280'+detail.backdrop_path:'',
      trailer:trailers.length?trailers[0].key:'',genre:(detail.genres||[]).map(function(x){return x.name;}).join(', ')};
  }
  async function personCredits(name,role,apiKey,signal){
    var term=normalize(name);
    var result=await query('/search/person',apiKey,{query:name,include_adult:false},signal);
    var people=(result.results||[]).filter(function(person){return Number.isSafeInteger(person.id)&&person.id>0;});
    var exact=people.filter(function(person){
      return [person.name,person.original_name].some(function(candidate){return normalize(candidate)===term;});
    });
    var selected=exact.length||role?exact:people.filter(function(person){
      return (' '+normalize(person.name)).indexOf(' '+term)!==-1;
    });
    var idIndex=new Map(),titleIndex=new Map();
    var jobs=await Promise.allSettled(selected.slice(0,3).map(async function(person){
      var data=await query('/person/'+person.id+'/combined_credits',apiKey,null,signal);
      var cast=role==='director'?[]:(data.cast||[]);
      var crew=role==='actor'?[]:(data.crew||[]).filter(function(credit){return credit.job==='Director';});
      function index(credits,label){
        credits.forEach(function(credit){
          if(!/^(movie|tv)$/.test(credit.media_type)||!credit.id)return;
          var kind=credit.media_type+':';
          var id=kind+credit.id;
          var info={id:id,label:label+' · '+person.name,year:String(credit.release_date||credit.first_air_date||'').slice(0,4)};
          if(!idIndex.has(id))idIndex.set(id,info.label);
          var titles=new Set([credit.title,credit.original_title,credit.name,credit.original_name].map(normalize).filter(Boolean));
          titles.forEach(function(title){
            var key=kind+title;
            if(!titleIndex.has(key))titleIndex.set(key,new Map());
            titleIndex.get(key).set(id,info);
          });
        });
      }
      index(crew,'Réalisation');index(cast,'Distribution');
    }));
    if(jobs.length&&jobs.every(function(job){return job.status==='rejected';}))throw jobs[0].reason;
    return function(item){
      var kind=item.type==='vod'?'movie:':'tv:';
      if(/^[1-9]\d*$/.test(item.tmdbId))return idIndex.get(kind+item.tmdbId)||'';
      var title=cleanTitle(item.name);
      var taggedYear=/\s+[(\[]?((?:19|20)\d{2})[)\]]?$/.exec(title);
      var candidates=titleIndex.get(kind+normalize(title));
      if(!candidates&&taggedYear)candidates=titleIndex.get(kind+normalize(title.slice(0,taggedYear.index)));
      if(!candidates)return '';
      var year=String(item.releaseDate||'').match(/^\d{4}/);
      var expected=year?year[0]:taggedYear?taggedYear[1]:'';
      var matches=Array.from(candidates.values()).filter(function(credit){return !expected||!credit.year||credit.year===expected;});
      return matches.length===1?matches[0].label:'';
    };
  }
  var artworkKey='';
  var artworkCache=new Map();
  function programmeArtwork(title,apiKey){
    var normalized=normalize(title);
    if(!apiKey||!normalized||/^(?:(?:le |les )?(?:journal|infos?|actualites|sport)|meteo|publicite|programmes de nuit)$/.test(normalized))return Promise.resolve('');
    if(apiKey!==artworkKey){artworkKey=apiKey;artworkCache.clear();}
    var cached=artworkCache.get(normalized);
    if(cached&&cached.expires>Date.now())return cached.promise;
    var entry={expires:Date.now()+1800000};
    entry.promise=(async function(){
      var ctrl=new AbortController();
      var timer=setTimeout(function(){ctrl.abort();},4000);
      try{
        var url='https://api.themoviedb.org/3/search/multi?language=fr-FR&include_adult=false&api_key='+encodeURIComponent(apiKey)+'&query='+encodeURIComponent(title);
        var response=await fetch(url,{signal:ctrl.signal});
        if(!response.ok)throw new Error('TMDB '+response.status);
        var data=await response.json();
        var matches=(Array.isArray(data.results)?data.results:[]).filter(function(item){
          return (item.media_type==='tv'||item.media_type==='movie')&&
            [item.name,item.title,item.original_name,item.original_title].some(function(name){return normalize(name)===normalized;});
        });
        if(matches.length!==1||Number(data.total_pages)>1)return '';
        var match=matches[0];
        var path=match.backdrop_path||match.poster_path||'';
        if(!/^\/[A-Za-z0-9_-]+[.](?:jpg|jpeg|png|webp)$/i.test(path))return '';
        entry.expires=Date.now()+21600000;
        return 'https://image.tmdb.org/t/p/w500'+path;
      }catch(_e){entry.expires=Date.now()+60000;return '';}
      finally{clearTimeout(timer);}
    })();
    if(artworkCache.size>=240)artworkCache.delete(artworkCache.keys().next().value);
    artworkCache.set(normalized,entry);
    return entry.promise;
  }
  global.TMDB={enrich:enrich,cleanTitle:cleanTitle,programmeArtwork:programmeArtwork,personCredits:personCredits};
})(window);
