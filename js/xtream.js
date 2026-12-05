/* Read-only Xtream-compatible Player API adapter; no credentials are shipped. */
(function (global) {
  'use strict';
  function normalizeUrl(input) {
    var val = String(input || '').trim().replace(/\/+$/,'');
    if (!/^https?:\/\//i.test(val)) throw new Error('L’adresse du serveur doit commencer par http:// ou https://.');
    var url = new URL(val);
    if (!url.hostname || url.username || url.password) throw new Error('Adresse de serveur invalide.');
    return url.origin + (url.pathname === '/' ? '' : url.pathname.replace(/\/+$/,''));
  }
  function Client(server, user, password) { this.server = normalizeUrl(server); this.user = String(user||'').trim(); this.password = String(password||''); if(!this.user||!this.password) throw new Error('Identifiant ou mot de passe manquant.'); }
  Client.prototype.url = function (action, params) {
    var args=['username='+encodeURIComponent(this.user),'password='+encodeURIComponent(this.password)];
    if(action)args.push('action='+encodeURIComponent(action));
    Object.keys(params||{}).forEach(function(k){args.push(encodeURIComponent(k)+'='+encodeURIComponent(params[k]));});
    return this.server + '/player_api.php?' + args.join('&');
  };
  Client.prototype.query = async function (action, params) {
    var ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    var timeout = ctrl ? setTimeout(function(){ctrl.abort();}, 18000) : null;
    try {
      var response = await fetch(this.url(action, params), {signal:ctrl?ctrl.signal:undefined,cache:'no-store'});
      if (!response.ok) throw new Error('Serveur indisponible (HTTP '+response.status+').');
      var content=await response.json();
      if (content === null || content === false) throw new Error('Réponse invalide du serveur Xtream.');
      return content;
    } catch(e) {
      if(e.name === 'AbortError') throw new Error('Le serveur met trop longtemps à répondre.');
      if(e instanceof TypeError) throw new Error('Connexion impossible : adresse, HTTPS/CORS ou réseau à vérifier.');
      throw e;
    } finally { if(timeout)clearTimeout(timeout); }
  };
  Client.prototype.authenticate = async function() {
    var data=await this.query('');
    if (!data.user_info || String(data.user_info.auth) !== '1' || (data.user_info.status && data.user_info.status !== 'Active')) throw new Error('Identifiants refusés ou compte non actif.');
    return data;
  };
  Client.prototype.load = async function () {
    var names=['get_live_categories','get_live_streams','get_vod_categories','get_vod_streams','get_series_categories','get_series'];
    var self=this;
    var responses=await Promise.all(names.map(function(n){return self.query(n).catch(function(e){return {error:e.message};});}));
    var errors=[];responses.forEach(function(r,i){if(!Array.isArray(r))errors.push(names[i]);});
    if(errors.length===names.length) throw new Error('Impossible de récupérer les listes du serveur.');
    function rows(index,field,fallback){
      var list=responses[index];
      if(!Array.isArray(list))return [];
      var valid=list.filter(function(row){
        if(!row||typeof row!=='object'||Array.isArray(row))return false;
        var id=fallback?(row[field]||row.id):row[field];
        return (typeof id==='string'&&id.trim()!=='')||Number.isFinite(id);
      });
      if(valid.length!==list.length)errors.push(names[index]);
      return valid;
    }
    return {live:rows(1,'stream_id',true).map(Catalog.live),vod:rows(3,'stream_id',true).map(Catalog.film),series:rows(5,'series_id',true).map(Catalog.series),
      categories:{live:rows(0,'category_id'),vod:rows(2,'category_id'),series:rows(4,'category_id')},warnings:errors};
  };
  Client.prototype.programmes = function(channel) {
    if(!this.epgCache)this.epgCache=new Map();
    var cache=this.epgCache;
    var entry=cache.get(channel.streamId);
    if(entry&&entry.expires>Date.now())return entry.promise;
    entry={expires:Date.now()+120000};
    entry.promise=this.query('get_short_epg',{stream_id:channel.streamId,limit:6}).then(EPG.entries).catch(function(){
      entry.expires=Date.now()+20000;
      return [];
    });
    if(cache.size>=160)cache.delete(cache.keys().next().value);
    cache.set(channel.streamId,entry);
    return entry.promise;
  };
  Client.prototype.replayProgrammes = async function(channel) {
    if(!this.replayCache)this.replayCache=new Map();
    var cache=this.replayCache;
    var key=channel.streamId;
    var entry=cache.get(key);
    if(!entry||entry.expires<=Date.now()){
      entry={expires:Date.now()+60000,promise:this.query('get_simple_data_table',{stream_id:key})};
      if(cache.size>=60)cache.delete(cache.keys().next().value);
      cache.set(key,entry);
    }
    var data;
    try{data=await entry.promise;}
    catch(error){if(cache.get(key)===entry)cache.delete(key);throw error;}
    var rows=Array.isArray(data)?data:data.epg_listings;
    var now=Date.now();
    var cutoff=channel.archiveDays?now-channel.archiveDays*86400000:0;
    return (Array.isArray(rows)?rows:[]).reduce(function(programmes,row){
      if(!row||Number(row.has_archive)!==1)return programmes;
      var programme=EPG.entries([row])[0];
      var start=String(row.start||'').slice(0,16).replace(/[ T]/,':');
      if(programme&&programme.end<=now&&programme.start>=cutoff&&/^\d{4}-\d{2}-\d{2}:\d{2}:\d{2}$/.test(start)){
        programme.archiveStart=start;
        programmes.push(programme);
      }
      return programmes;
    },[]).sort(function(a,b){return b.start-a.start;});
  };
  Client.prototype.replayUrl = function(item,offsetMinutes) {
    var programme=item.programme;
    var duration=Math.ceil((programme.end-programme.start)/60000);
    var start=programme.archiveStart;
    if(offsetMinutes){
      var wallTime=Date.parse(start.slice(0,10)+'T'+start.slice(11)+':00Z');
      start=new Date(wallTime+offsetMinutes*60000).toISOString().slice(0,16).replace('T',':');
      duration=Math.max(1,duration-offsetMinutes);
    }
    return this.server+'/timeshift/'+[this.user,this.password,duration].map(encodeURIComponent).join('/')+'/' +
      start+'/'+encodeURIComponent(item.streamId)+'.ts';
  };
  Client.prototype.details = function (item) {
    if (item.type === 'vod') {
      if (!this.vodDetails) this.vodDetails = new WeakMap();
      var cache = this.vodDetails;
      if (!cache.has(item)) {
        var request = this.query('get_vod_info',{vod_id:item.streamId}).catch(function(error){
          cache.delete(item);
          throw error;
        });
        cache.set(item,request);
      }
      return cache.get(item);
    }
    if (item.type === 'series') return this.query('get_series_info',{series_id:item.streamId});
    return Promise.resolve({});
  };
  Client.prototype.vodUrl = async function(item) {
    var details = await this.details(item).catch(function(){return {};});
    var movie = details.movie_data || {};
    var info = details.info || {};
    var extension = [movie.container_extension,info.container_extension,item.extension,'mp4']
      .map(function(value){return String(value || '').trim().replace(/^\./,'').toLowerCase();})
      .find(function(value){return /^[a-z0-9]+$/.test(value);});
    return this.mediaUrl({type:'vod',streamId:movie.stream_id || item.streamId,extension:extension});
  };
  Client.prototype.mediaUrl = function (item, episode) {
    var id=episode ? episode.id : item.streamId;
    var ext = String(episode ? episode.container_extension : item.extension || (item.type==='live'?(this.liveFormat||'m3u8'):'mp4')).replace(/[^\w]/g,'') || 'mp4';
    var path=episode?'series':item.type==='live'?'live':'movie';
    return this.server + '/' + path + '/' + encodeURIComponent(this.user) + '/' + encodeURIComponent(this.password) + '/' + encodeURIComponent(id) + '.' + ext;
  };
  global.Xtream={Client:Client,normalizeUrl:normalizeUrl};
})(window);
