/* Viewing progress contains catalog identifiers and playback times only. */
(function(global){
  'use strict';
  function episodes(item){
    if(!item||!item.episodes)return [];
    return Object.keys(item.episodes).sort(function(a,b){return Number(a)-Number(b);}).reduce(function(list,season){
      var items=Array.isArray(item.episodes[season])?item.episodes[season]:[];
      return list.concat(items.map(function(episode){return {episode:episode,season:season};}));
    },[]);
  }
  function entry(history,item,episode){
    var episodeId=episode?String(episode.id):null;
    return history.find(function(record){return record.item===item.id&&record.episode===episodeId;});
  }
  function record(history,item,episode,season,time,complete){
    var old=entry(history,item,episode);
    if(episode&&old&&old.complete&&!complete)return history;
    var position=Math.floor(time.current||0);
    var duration=Math.floor(time.duration||0);
    if(!complete&&(position<5000||!Number.isFinite(position)))return history;
    if(!Number.isFinite(duration)||duration<=0)duration=old?old.duration:0;
    var next={item:item.id,episode:episode?String(episode.id):null,season:season||null,
      title:episode?String(episode.title||''):'',position:complete?duration:position,duration:duration,complete:complete};
    if(item.type==='replay')next.replay=Object.assign({channelId:item.channelId},item.programme);
    return [next].concat(history.filter(function(value){return value!==old;})).slice(0,500);
  }
  function forSeries(history,item,season){
    var options=episodes(item);
    var seen=history.find(function(record){return record.item===item.id&&(!season||record.season===season);});
    var available=season?options.filter(function(value){return value.season===season;}):options;
    if(seen){
      var index=available.findIndex(function(value){return String(value.episode.id)===seen.episode;});
      if(index>=0){
        if(!seen.complete)return available[index];
        if(available[index+1])return available[index+1];
      }
    }
    return available[0];
  }
  function nextEpisode(item,episode){
    if(!episode)return null;
    var list=episodes(item);
    var index=list.findIndex(function(value){return String(value.episode.id)===String(episode.id);});
    return index>=0?list[index+1]:null;
  }
  global.Viewing={episodes:episodes,entry:entry,record:record,forSeries:forSeries,nextEpisode:nextEpisode};
})(window);
