import {useState} from 'react';
import {create} from 'zustand';
import {dialog,useText} from './state';

// Keep transport objects and raw reports outside React state and IPC.
interface Counter {bytes:number;time:number}
interface Sample {
    box?:HTMLElement; video:boolean; desktop:boolean; rate?:number; codec?:string;
    width?:number; height?:number; fps?:number;
}
interface Snapshot {down?:number;up?:number;tracks:Sample[]}
const useStats=create<Snapshot>(()=>({tracks:[]}));
const number=(n:unknown)=>typeof n==='number'&&Number.isFinite(n)&&n>=0?n:undefined;
// The meeting counter owns the single main-connection sample. Only resolve
// individual track identities while the member pane is open.
export function trackMeter(){
    let last:RTCPeerConnection|undefined;
    let previous=new Map<string,Counter>();
    return (pc?:RTCPeerConnection,report?:RTCStatsReport)=>{
        const snapshot:Snapshot={tracks:[]};
        const next=new Map<string,Counter>();
        const down:number[]=[],up:number[]=[];
        if(pc!==last)previous.clear();
        last=pc;
        if(pc&&report){
            const members=dialog('mixer').open;
            for(const r of report.values()){
                const inbound=r.type==='inbound-rtp';
                if(!inbound&&r.type!=='outbound-rtp')continue;
                const bytes=number(inbound?r.bytesReceived:r.bytesSent);
                const time=number(r.timestamp);
                const old=previous.get(r.id);
                let rate;
                if(bytes!==undefined&&time!==undefined){
                    next.set(r.id,{bytes,time});
                    if(old&&time>old.time&&time-old.time<=5000&&bytes>=old.bytes){
                        rate=(bytes-old.bytes)*8/(time-old.time);
                        (inbound?down:up).push(rate);
                    }
                }
                if(!members||!inbound||typeof r.trackIdentifier!=='string')continue;
                const source=window.controls.source(r.trackIdentifier);
                if(!source)continue;
                const raw=report.get(r.codecId)?.mimeType;
                const codec=typeof raw==='string'?raw.match(/^(?:video|audio)\/(vp8|vp9|av1|h26[45]|opus|red|pcmu|pcma)$/i)?.[1]:undefined;
                snapshot.tracks.push({...source,video:r.kind==='video',rate,codec,
                    width:number(r.frameWidth),height:number(r.frameHeight),fps:number(r.framesPerSecond)});
            }
        }
        previous=next;
        const sum=(values:number[])=>values.length?Math.round(values.reduce((a,b)=>a+b,0)):undefined;
        snapshot.down=sum(down);snapshot.up=sum(up);
        useStats.setState(snapshot,true);
    };
}
const speed=(n?:number)=>n===undefined?'—':Math.round(n)+' kbps';
export function MainRates(){
    const {up,down}=useStats();
    const t=useText();
    return <div className="statLine"><span>{t('主连接 RTP 实测','Main RTP')}</span><bdi>↑ {speed(up)}　↓ {speed(down)}</bdi></div>;
}
export function TrackStats({box}:{box:HTMLElement}){
    const t=useText();
    const [expanded,toggle]=useState(false);
    const rows=useStats(s=>s.tracks).filter(r=>r.box===box);
    if(!rows.length)return null;
    return <>
        <button className="plain trackDetails" aria-expanded={expanded} onClick={()=>toggle(!expanded)}>{t('接收统计','Inbound statistics')}</button>
        {expanded&&rows.map((r,i)=><p className="trackRow" key={i}>{[
            r.video?r.desktop?t('共享画面','Screen'):t('视频','Video'):t('音频','Audio'),
            r.codec,r.width&&r.height?r.width+'×'+r.height:null,
            r.fps!==undefined?r.fps+' fps':null,speed(r.rate)
        ].filter(Boolean).join('　')}</p>)}
    </>;
}
