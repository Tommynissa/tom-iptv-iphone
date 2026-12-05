(function(global){
  'use strict';
  function text(value){
    var plain=String(value||'').trim();
    if(!plain||!/^[A-Za-z0-9+/]+={0,2}$/.test(plain))return plain;
    try{
      var bytes=Uint8Array.from(atob(plain),function(char){return char.charCodeAt(0);});
      var decoded=new TextDecoder('utf-8',{fatal:true}).decode(bytes).trim();
      if(decoded&&!/[\u0000-\u0008\u000e-\u001f\u007f]/.test(decoded))return decoded;
    }catch(_e){}
    return plain;
  }
  function time(timestamp,date){
    if(timestamp!==null&&timestamp!==undefined&&timestamp!==''){
      var value=Number(timestamp);
      if(Number.isFinite(value)&&value>0)return value<100000000000?value*1000:value;
    }
    return Date.parse(String(date||'').replace(' ','T'));
  }
  function entries(data){
    var list=Array.isArray(data)?data:data&&data.epg_listings;
    if(!Array.isArray(list))return [];
    return list.map(function(program){
      if(!program||typeof program!=='object')return null;
      return {title:text(program.title),description:text(program.description||program.plot),start:time(program.start_timestamp,program.start),
        end:time(program.stop_timestamp||program.end_timestamp,program.end||program.stop)};
    }).filter(function(program){return program&&program.title&&Number.isFinite(program.start)&&program.end>program.start;})
      .sort(function(a,b){return a.start-b.start;});
  }
  function nowNext(list,now){
    return {
      current:list.find(function(program){return program.start<=now&&program.end>now;}),
      next:list.find(function(program){return program.start>now;})
    };
  }
  global.EPG={entries:entries,nowNext:nowNext};
})(window);
