/* Samsung AVPlay transport; HTML5 playback for web browsers. */
(function(global){
  'use strict';
  function Player() {this.engine=null;this.playing=false;this.busy=false;this.serial=0;this.onError=function(){};this.onEnded=function(){};}
  Player.prototype.start=function(url, onError, onEnded, onSubtitle, resumeAt, onPhase){
    this.close();this.serial++;var token=this.serial;var self=this;
    function phase(name,percent){
      if(token===self.serial&&onPhase)onPhase(name,percent);
    }
    this.onError=onError||function(){};this.onEnded=onEnded||function(){};
    if(!url){this.onError('Ce catalogue est une démonstration : aucun flux vidéo n’est fourni.');return;}
    phase('preparing');
    if(global.webapis && global.webapis.avplay){
      var p=global.webapis.avplay;this.engine='avplay';this.busy=true;
      try{
        p.open(url);
        if(onSubtitle&&typeof p.setSilentSubtitle==='function'){
          try{p.setSilentSubtitle(true);}catch(_e){}
        }
        p.setDisplayRect(0,0,1920,1080);
        p.setListener({onbufferingstart:function(){phase('buffering');},
          onbufferingcomplete:function(){phase(self.playing?'playing':'preparing');},
          onbufferingprogress:function(percent){phase('buffering',percent);},
          onstreamcompleted:function(){if(token===self.serial)self.onEnded();},
          onerror:function(code){
            if(token!==self.serial)return;
            var message=code==='PLAYER_ERROR_CONNECTION_FAILED'?'Connexion au flux impossible.':'Le lecteur Samsung a interrompu la lecture.';
            self.onError(message,true,code);
          },
          onsubtitlechange:function(duration,text){if(token===self.serial&&onSubtitle)onSubtitle(duration,text);},
          onevent:function(){}});
        p.prepareAsync(function(){
          if(token!==self.serial)return;
          self.busy=false;
          try{p.play();self.playing=true;phase('playing');if(resumeAt)self.seekTo(resumeAt);}catch(e){self.onError('Le lecteur Samsung n’a pas pu démarrer.');}
        },function(e){if(token===self.serial){self.busy=false;self.onError('La préparation du flux a échoué.',true,e&&e.code);}});
      }catch(e){this.busy=false;this.onError('Le lecteur Samsung n’a pas pu ouvrir le flux.',true,e&&e.code);}
    } else {
      this.engine='html5';var v=document.getElementById('html-player');
      v.style.display='block';v.src=url;v.controls=false;
      v.onwaiting=function(){phase('buffering');};
      v.onplaying=function(){self.playing=true;phase('playing');};
      v.onerror=function(){if(token===self.serial)self.onError('Le navigateur ne peut pas lire ce flux. Essaie un flux HLS ou une vidéo MP4 compatible.');};
      v.onended=function(){if(token===self.serial)self.onEnded();};
      v.onloadedmetadata=resumeAt?function(){
        if(token===self.serial)self.seekTo(resumeAt);
      }:null;
      v.play().then(function(){if(token===self.serial){self.playing=true;phase('playing');}}).catch(function(error){
        if(token!==self.serial)return;
        if(error.name==='NotAllowedError')phase('ready');
        else self.onError('Lecture refusée ou codec non pris en charge.');
      });
    }
  };
  Player.prototype.close=function(){
    this.serial++;this.playing=false;
    if(this.engine==='avplay' && global.webapis && global.webapis.avplay){
      try{var p=global.webapis.avplay;var state=p.getState();if(state==='PLAYING'||state==='PAUSED'||state==='READY')p.stop();if(p.getState()!=='NONE')p.close();}catch(e){try{global.webapis.avplay.close();}catch(_e){}}
    }
    if(this.engine==='html5') {var v=document.getElementById('html-player');if(v){v.onwaiting=null;v.onplaying=null;v.onerror=null;v.onended=null;v.onloadedmetadata=null;v.pause();v.removeAttribute('src');v.load();v.style.display='none';}}
    this.engine=null;this.busy=false;this.seeking=false;this.pendingAudio=null;
  };
  Player.prototype.toggle=function(){
    try{
      if(this.engine==='avplay'){
        var p=global.webapis.avplay, s=p.getState();
        if(s==='PLAYING'){p.pause();this.playing=false;}else if(s==='PAUSED'){
          p.play();this.playing=true;
          if(this.pendingAudio!==null){
            var pending=this.pendingAudio;this.pendingAudio=null;
            if(!this.selectAudio(pending))this.onError('Impossible de changer la piste audio.',false);
          }
        }
      } else if(this.engine==='html5') {
        var v=document.getElementById('html-player');
        var self=this, token=this.serial;
        if(v.paused){
          v.play().catch(function(){
            if(token===self.serial)self.onError('La lecture n’a pas pu démarrer.',false);
          });
        }else{v.pause();this.playing=false;}
      }
    }catch(e){this.onError('Cette commande est indisponible sur ce flux.',false);}
  };
  Player.prototype.timeline=function(){
    if(this.busy)return null;
    try{
      if(this.engine==='avplay'){
        var p=global.webapis.avplay;
        if(!/^(READY|PLAYING|PAUSED)$/.test(p.getState()))return null;
        return {current:p.getCurrentTime(),duration:p.getDuration()};
      }
      if(this.engine==='html5'){
        var video=document.getElementById('html-player');
        if(video.readyState>0)return {current:video.currentTime*1000,duration:video.duration*1000};
      }
    }catch(_e){}
    return null;
  };
  function trackFlag(value){
    return value===true||value===1||/^(?:1|true|yes)$/i.test(String(value||'').trim());
  }
  function trackMetadata(index,language,label,info){
    var name=String(label||'').trim();
    var disposition=info.disposition||{};
    var channels=Number(info.channels||info.channel_count||info.audio_channels);
    var layout=String(info.channel_layout||info.audio_channel_layout||'').trim();
    var codec=String(info.fourCC||info.codec||info.codec_name||'').replace(/^audio\/(?:x-)?/i,'').replace(/[^a-z0-9]/gi,'').toLowerCase();
    var surround=(layout+' '+name).match(/(?:^|[^0-9])(5\.1|7\.1(?:\.4)?)(?=$|[^0-9])/);
    var sound=surround?surround[1]:
      channels===1||/^mono$/i.test(layout)?'Mono':
      channels===2||/^stereo$/i.test(layout)?'Stéréo':
      channels===6&&/^(?:ac3|a52)$/.test(codec)?'5.1':
      Number.isInteger(channels)&&channels>2?channels+' canaux':'';
    return {
      index:index,language:language||'',label:name,sound:sound,
      original:[info.original,info.is_original,disposition.original].some(trackFlag)||
        /(?:^|[^a-z])(?:v\.?o\.?|version originale|original(?: audio)?)(?:$|[^a-z])/i.test(name),
      forced:[info.forced,info.is_forced,info.track_forced,disposition.forced].some(trackFlag)||
        (!/\b(?:non|not)[ -]+(?:forced|forc[ée]s?)/i.test(name)&&
          /(?:^|[^a-z])(?:forced|forc[ée]s?)(?:$|[^a-z])/i.test(name))
    };
  }
  Player.prototype.tracks=function(type){
    if(this.busy)return [];
    try{
      if(this.engine==='avplay'){
        var p=global.webapis.avplay;
        if(!/^(PLAYING|PAUSED)$/.test(p.getState()))return [];
        return p.getTotalTrackInfo().filter(function(track){return track.type===type;}).map(function(track){
          var info=track.extra_info||{};
          if(typeof info==='string'){try{info=JSON.parse(info)||{};}catch(_e){info={};}}
          return trackMetadata(track.index,info.track_lang||info.language,info.track_name||info.label||info.title,info);
        });
      }
      if(this.engine==='html5'){
        return Array.from(document.getElementById('html-player')[type==='TEXT'?'textTracks':'audioTracks']||[]).map(function(track,index){
          return trackMetadata(index,track.language,track.label,{});
        });
      }
    }catch(_e){}
    return [];
  };
  Player.prototype.selectSubtitle=function(index){
    try{
      if(this.engine==='avplay'){
        var p=global.webapis.avplay;
        if(index!==null)p.setSelectTrack('TEXT',index);
        p.setSilentSubtitle(index===null);
        return true;
      }
      if(this.engine==='html5'){
        Array.from(document.getElementById('html-player').textTracks).forEach(function(track,i){
          track.mode=i===index?'showing':'disabled';
        });
        return true;
      }
    }catch(_e){}
    return false;
  };
  Player.prototype.selectAudio=function(index){
    try{
      if(this.engine==='avplay'){
        var avplay=global.webapis.avplay;
        if(avplay.getState()==='PAUSED'){this.pendingAudio=index;return 'pending';}
        avplay.setSelectTrack('AUDIO',index);
        return true;
      }
      var tracks=this.engine==='html5'&&document.getElementById('html-player').audioTracks;
      if(tracks){
        Array.from(tracks).forEach(function(track,i){track.enabled=i===index;});
        return true;
      }
    }catch(_e){}
    return false;
  };
  Player.prototype.seekTo=function(target){
    var timeline=this.timeline();
    if(!timeline||this.seeking)return;
    var position=Math.max(0,Math.round(target));
    if(Number.isFinite(timeline.duration)&&timeline.duration>0)position=Math.min(position,timeline.duration);
    try{
      if(this.engine==='avplay'){
        // AVPlay rejects seeks to the exact start or end of the stream.
        if(timeline.duration<=1)return;
        position=Math.max(1,Math.min(position,timeline.duration-1));
        var self=this, token=this.serial;
        this.seeking=true;
        global.webapis.avplay.seekTo(position,function(){
          if(token===self.serial)self.seeking=false;
        },function(){
          if(token===self.serial){self.seeking=false;self.onError('Navigation indisponible sur ce flux.',false);}
        });
      }
      else document.getElementById('html-player').currentTime=position/1000;
    }catch(e){this.seeking=false;this.onError('Navigation indisponible sur ce flux.',false);}
  };
  global.TVPlayer=Player;
})(window);
