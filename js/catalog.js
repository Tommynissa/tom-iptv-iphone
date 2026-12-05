/* Shared catalog normalization and deterministic demo data. No feeds or media are bundled. */
(function (global) {
  'use strict';
  function str(v) { return v === undefined || v === null ? '' : String(v).trim(); }
  function titleClean(name) { return str(name).replace(/\s*[\[(](?:4K|UHD|FHD|FULL\s*HD|1080P|HD|720P|SD|480P)[\])]\s*/ig,' ').replace(/\s+(?:4K|UHD|FHD|FULL\s*HD|1080P|HD|720P|SD|480P)\s*$/i,'').replace(/\s+/g,' ').trim(); }
  function channelKey(name) {
    var cleaned = str(name).normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLocaleLowerCase('fr')
      .replace(/[\[\](){}|:._\u2013\u2014-]+/g,' ')
      .replace(/\b(?:4k|uhd|2160p|fhd|full\s*hd|1080[pi]|hd|720p|sd|480[pi]|576[pi]|hevc|h26[45]|x26[45])\b(?:\+(?=\s|$))?/g,' ')
      .replace(/\s+/g,' ').trim();
    return cleaned || str(name).toLocaleLowerCase('fr');
  }
  function quality(name) {
    var n = str(name);
    if (/(?:^|[^a-z\d])(?:4K|UHD|2160P)(?:[^a-z\d]|$)/i.test(n)) return '4K';
    if (/(?:^|[^a-z\d])(?:FHD|FULL\s*HD|1080[PI])(?:[^a-z\d]|$)/i.test(n)) return 'FHD';
    if (/(?:^|[^a-z\d])(?:HD|720P)(?:[^a-z\d]|$)/i.test(n)) return 'HD';
    if (/(?:^|[^a-z\d])(?:SD|480[PI]|576[PI])(?:[^a-z\d]|$)/i.test(n)) return 'SD';
    return 'INCONNU';
  }
  var rank = {'4K':5,'FHD':4,'HD':3,'INCONNU':2,'SD':1};
  function distinctQuality(list, mode, acrossGroups) {
    var groups = new Map();
    (list || []).forEach(function (channel) {
      var q = channel.quality || quality(channel.name);
      var accepted = mode === 'all' || (mode === 'premium' ? q === '4K' || q === 'FHD' : mode === 'sd' ? q === 'SD' : q === 'HD' || q === 'INCONNU');
      if (!accepted) return;
      var key = acrossGroups ? channelKey(channel.name) : titleClean(channel.name).toLocaleLowerCase('fr') + '|' + (channel.categoryId || '');
      var previous = groups.get(key);
      var priority = acrossGroups && q === 'INCONNU' ? 0 : rank[q];
      if (!previous || priority > previous.priority) groups.set(key, {channel:channel,priority:priority});
    });
    return Array.from(groups.values(),function (entry) { return entry.channel; });
  }
  function dateValue(raw) {
    if (!raw) return 0;
    var s = str(raw);
    if (/^\d{10,13}$/.test(s)) return Number(s) * (s.length === 10 ? 1000 : 1);
    if (/^\d{4}$/.test(s)) return Date.parse(s + '-01-01') || 0;
    var n = Date.parse(s.replace(/^(\d{2})-(\d{2})-(\d{4})$/, '$3-$2-$1'));
    return isNaN(n) ? 0 : n;
  }
  function ratingNumber(raw) { var n = parseFloat(str(raw).replace(',','.')); return Number.isFinite(n) ? Math.max(0, Math.min(10, n)) : 0; }
  function sorted(list, kind) {
    var copy = (list || []).slice();
    if (kind === 'rated') return copy.filter(function (x){return x.rating > 0;}).sort(function (a,b) { return b.rating - a.rating || dateValue(b.releaseDate) - dateValue(a.releaseDate); });
    return copy.filter(function (x) { return dateValue(x.releaseDate) > 0; }).sort(function (a,b) { return dateValue(b.releaseDate) - dateValue(a.releaseDate); });
  }
  function backdropUrl(value) { return str(Array.isArray(value) ? value.find(function(url){return str(url);}) : value); }
  function film(raw) {
    var info = raw.info || raw;
    return { id:'vod:'+str(raw.stream_id || raw.id), type:'vod', streamId: str(raw.stream_id || raw.id), name: str(raw.name || raw.title || 'Film'),
      image: str(raw.stream_icon || raw.cover || info.movie_image || info.cover_big), backdrop: backdropUrl(info.backdrop_path || raw.backdrop_path || raw.backdrop),
      categoryId: str(raw.category_id || raw.categoryId), addedDate:str(raw.added || raw.addedDate), releaseDate:str(info.releasedate || info.release_date || info.releaseDate || raw.releasedate || raw.release_date || raw.releaseDate || ''),
      rating: ratingNumber(info.rating_5based && !info.rating ? Number(info.rating_5based)*2 : info.rating || raw.rating),
      plot:str(info.plot || info.description || raw.plot), cast:str(info.cast || info.actors || raw.cast || raw.actors), director:str(info.director || raw.director),
      duration:str(info.duration || raw.duration), genre:str(info.genre || raw.genre), trailer:str(info.youtube_trailer || raw.youtube_trailer),
      tmdbId:str(info.tmdb_id || info.tmdb || raw.tmdbId), extension:str(raw.container_extension || raw.extension || 'mp4') };
  }
  function series(raw) {
    var info = raw.info || raw;
    return {id:'series:'+str(raw.series_id || raw.id),type:'series',streamId:str(raw.series_id || raw.id),name:str(raw.name || raw.title || 'Série'),
      image:str(raw.cover || raw.stream_icon || info.cover), backdrop:backdropUrl(info.backdrop_path || raw.backdrop_path || raw.backdrop), categoryId:str(raw.category_id || raw.categoryId), addedDate:str(raw.added || raw.last_modified || raw.addedDate),
      releaseDate:str(info.releaseDate || info.release_date || info.releasedate || raw.releaseDate || raw.release_date || raw.releasedate || ''),
      rating:ratingNumber(info.rating || raw.rating), plot:str(info.plot || info.description || raw.plot), cast:str(info.cast || info.actors || raw.cast || raw.actors),
      director:str(info.director || raw.director),genre:str(info.genre || raw.genre), trailer:str(info.youtube_trailer || raw.youtube_trailer),tmdbId:str(info.tmdb_id || info.tmdb || raw.tmdbId),episodes:[]};
  }
  function live(raw) {
    var name = str(raw.name || 'Chaîne');
    return {id:'live:'+str(raw.stream_id || raw.id),type:'live',streamId:str(raw.stream_id || raw.id),name:name, image:str(raw.stream_icon),
      categoryId:str(raw.category_id), quality:quality(name),epgChannelId:str(raw.epg_channel_id),
      archive:Number(raw.tv_archive)===1,archiveDays:Math.max(0,Number(raw.tv_archive_duration)||0)};
  }
  function entry(id, type, name, date, rating, genre, plot, cast, season) {
    return {id:type+':'+id,type:type,streamId:id,name:name,releaseDate:date,rating:rating,genre:genre,plot:plot,cast:cast,image:'',backdrop:'',trailer:'',duration:type==='vod'?'1h 54min':'',episodes:season?{ '1':[{id:'demo-e1',title:'Épisode 1',episode_num:1,container_extension:'mp4'}, {id:'demo-e2',title:'Épisode 2',episode_num:2,container_extension:'mp4'}]}:[]};
  }
  var demo = {
    vod: [entry('f1','vod','Les frontières du ciel','2026-09-15',8.6,'Aventure','Une traversée spectaculaire aux confins du monde connu.','Léa Morel, Adam Varenne'),entry('f2','vod','Lueur polaire','2026-06-12',8.1,'Drame','Une rencontre inattendue sous les aurores boréales.','Élise Bertrand, Hugo Perrin'),entry('f3','vod','Dernier Signal','2025-11-21',9.2,'Science-fiction','Un signal inconnu interrompt les communications terrestres.','Nina Valès, Malik Renaud'),entry('f4','vod','Rivages','2026-10-02',7.7,'Romance','Deux destins se croisent au bord de la Méditerranée.','Camille Dumas, Paul Rey'),entry('f5','vod','Zone Zéro','2025-07-21',8.8,'Thriller','Une enquête plonge une équipe dans une ville abandonnée.','Noé Laurent, Myriam Solis'),entry('f6','vod','Éclipse','2026-08-04',7.4,'Fantastique','La lumière disparaît et d’anciens mystères se réveillent.','Clara Durand, Axel Klein')],
    series:[entry('s1','series','Horizons','2026-10-12',9.3,'Drame','Une famille réinvente son avenir entre deux continents.','Marie Lopez, Thomas Serin',true),entry('s2','series','Échos','2026-09-11',8.9,'Mystère','Les habitants d’une petite ville reçoivent de curieux messages.','Sarah Colin, Julien Arnaud',true),entry('s3','series','Ligne de fuite','2025-12-05',9.1,'Policier','Une analyste remonte la piste d’un réseau invisible.','Emma Vidal, Michel Dario',true),entry('s4','series','Les saisons','2026-07-20',8.0,'Comédie','Une colocation devient un laboratoire de vie.','Alba Laurent, Luc Picard',true),entry('s5','series','Constellation','2026-06-01',8.5,'Science-fiction','Un équipage découvre une planète aux lois étranges.','André Savin, Lola Farel',true)],
    live:[{stream_id:'101',name:'FRANCE INFO 4K',category_id:'fr'}, {stream_id:'102',name:'CINÉ ÉVASION FHD',category_id:'cin'}, {stream_id:'103',name:'SPORT MAX 4K',category_id:'sport'}, {stream_id:'104',name:'DOCUMENTAIRE FHD',category_id:'doc'}, {stream_id:'105',name:'FRANCE INFO SD',category_id:'fr'}, {stream_id:'106',name:'SPORT MAX HD',category_id:'sport'}, {stream_id:'107',name:'MUSIQUE LIVE',category_id:'other'}].map(live),
    categories:{live:[{category_id:'fr',category_name:'France'},{category_id:'sport',category_name:'Sport'},{category_id:'cin',category_name:'Cinéma'},{category_id:'doc',category_name:'Documentaires'},{category_id:'other',category_name:'Autres'}],vod:[],series:[]}
  };
  global.Catalog = {quality:quality,channelKey:channelKey,distinctQuality:distinctQuality,dateValue:dateValue,sorted:sorted,film:film,series:series,live:live,demo:demo};
})(window);
