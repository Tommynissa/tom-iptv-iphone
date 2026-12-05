(function(global){
  'use strict';

  function httpUrl(value,base){
    if(!value)return null;
    try{
      var url=new URL(value,base);
      return /^https?:$/.test(url.protocol)?url.href:null;
    }catch(_e){return null;}
  }

  function attributes(line){
    var result={};
    var pattern=/([A-Z0-9-]+)=("[^"]*"|[^,]+)/g;
    var match;
    while((match=pattern.exec(line)))result[match[1]]=match[2].replace(/^"|"$/g,'');
    return result;
  }

  function imageSegments(text,base){
    if(!/^#EXTM3U\s/.test(text)||!/^#EXT-X-IMAGES-ONLY\s*$/m.test(text)||!/^#EXT-X-ENDLIST\s*$/m.test(text))return [];
    var start=0,duration=0,tiles=null,gap=false;
    var segments=[];
    text.split(/\r?\n/).forEach(function(line){
      line=line.trim();
      if(line.indexOf('#EXTINF:')===0)duration=Number(line.slice(8).split(',')[0]);
      else if(line.indexOf('#EXT-X-TILES:')===0)tiles=attributes(line);
      else if(line==='#EXT-X-GAP'||line.indexOf('#EXT-X-BYTERANGE:')===0)gap=true;
      else if(line&&line[0]!=='#'&&Number.isFinite(duration)&&duration>0){
        var end=start+duration;
        var url=gap?null:httpUrl(line,base);
        if(url)segments.push({start:start,end:end,url:url,tiles:tiles});
        start=end;duration=0;tiles=null;gap=false;
      }
    });
    return segments;
  }

  async function load(url,signal){
    var options={signal:signal,credentials:'omit',referrerPolicy:'no-referrer'};
    var master=await fetch(url,options);
    if(!master.ok)return [];
    var text=await master.text();
    if(!/^#EXTM3U\s/.test(text))return [];
    var tracks=text.match(/^#EXT-X-IMAGE-STREAM-INF:.*$/gm)||[];
    var playlist=tracks.map(attributes).filter(function(track){return !track.CODECS||track.CODECS==='jpeg';})
      .map(function(track){return httpUrl(track.URI,master.url||url);}).find(Boolean);
    if(!playlist)return [];
    var images=await fetch(playlist,options);
    return images.ok?imageSegments(await images.text(),images.url||playlist):[];
  }

  function frameAt(segments,time){
    var segment=segments.find(function(entry){return time>=entry.start&&time<entry.end;});
    if(!segment)return null;
    if(!segment.tiles)return {url:segment.url};
    var tiles=segment.tiles;
    var size=/^(\d+)x(\d+)$/.exec(tiles.RESOLUTION);
    var grid=/^(\d+)x(\d+)$/.exec(tiles.LAYOUT);
    var duration=Number(tiles.DURATION);
    if(!size||!grid||!Number.isFinite(duration)||duration<=0)return null;
    var width=Number(size[1]),height=Number(size[2]),columns=Number(grid[1]),rows=Number(grid[2]);
    var index=Math.floor((time-segment.start)/duration);
    if(!width||!height||!columns||!rows||index>=columns*rows)return null;
    return {url:segment.url,ratio:height/width,columns:columns,rows:rows,column:index%columns,row:Math.floor(index/columns)};
  }

  global.SeekThumbnails={load:load,frameAt:frameAt};
})(window);
