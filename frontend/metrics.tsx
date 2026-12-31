import {useEffect,useState} from 'react';
import {create} from 'zustand';
import {dialog,useText} from './state';

// Keep transport objects and raw reports outside React state and IPC.
interface Counter {bytes:number;time:number}
interface Sample {
    box?:HTMLElement; video:boolean; desktop:boolean; rate?:number; codec?:string;
    width?:number; height?:number; fps?:number;
}
interface Snapshot {down?:number;up?:number;estimate?:number;tracks:Sample[]}
const empty:Snapshot={tracks:[]};
const useStats=create<Snapshot>(()=>empty);
const number=(n:unknown)=>typeof n==='number'&&Number.isFinite(n)&&n>=0?n:undefined;
export function useMeasure(){
    useEffect(()=>{
        let last:RTCPeerConnection|undefined;
        let previous=new Map<string,Counter>();
        let timer:number|undefined,revision=0;
        const panels=['overviewPanel','mixer'].map(dialog);
        async function sample(id:number){
            const snapshot:Snapshot={tracks:[]};
            try {
                const pc=window.controls.connection();
                if(!pc)throw Error();
                const report=await pc.getStats();
                if(id!==revision||pc!==window.controls.connection())return;
                if(last!==pc)previous.clear();
                last=pc;
                const next=new Map<string,Counter>();
                const down:number[]=[],up:number[]=[];
                for(const r of report.values()){
                    if(r.type==='transport'){
                        const pair=report.get(r.selectedCandidatePairId);
                        const bps=number(pair?.availableOutgoingBitrate);
                        if(bps!==undefined)snapshot.estimate=Math.round(bps/1000);
                    }
                    const inbound=r.type==='inbound-rtp';
                    if(!inbound&&r.type!=='outbound-rtp')continue;
                    const bytes=number(inbound?r.bytesReceived:r.bytesSent);
                    const time=number(r.timestamp);
                    const old=previous.get(r.id);
                    let rate;
                    if(bytes!==undefined&&time!==undefined){
                        next.set(r.id,{bytes,time});
                        if(old&&time>old.time&&bytes>=old.bytes){
                            rate=(bytes-old.bytes)*8/(time-old.time);
                            (inbound?down:up).push(rate);
                        }
                    }
                    if(!inbound||typeof r.trackIdentifier!=='string')continue;
                    const source=window.controls.source(r.trackIdentifier);
                    if(!source)continue;
                    const raw=report.get(r.codecId)?.mimeType;
                    const codec=typeof raw==='string'?raw.match(/^(?:video|audio)\/(vp8|vp9|av1|h26[45]|opus|red|pcmu|pcma)$/i)?.[1]:undefined;
                    snapshot.tracks.push({...source,video:r.kind==='video',rate,codec,
                        width:number(r.frameWidth),height:number(r.frameHeight),fps:number(r.framesPerSecond)});
                }
                previous=next;
                const sum=(values:number[])=>values.length?Math.round(values.reduce((a,b)=>a+b,0)):undefined;
                snapshot.down=sum(down);snapshot.up=sum(up);
            } catch { previous.clear(); }
            finally {
                if(id===revision){
                    useStats.setState(snapshot,true);
                    timer=window.setTimeout(()=>sample(id),1000);
                }
            }
        }
        function reset(){
            window.clearTimeout(timer);revision++;previous.clear();last=undefined;
            useStats.setState(empty,true);
        }
        function toggle(){
            reset();
            if(panels.some(p=>p.open))void sample(revision);
        }
        for(const panel of panels)panel.addEventListener('toggle',toggle);
        return ()=>{reset();for(const panel of panels)panel.removeEventListener('toggle',toggle);};
    },[]);
}
const speed=(n?:number)=>n===undefined?'—':Math.round(n)+' kbps';
export function Network(){
    const t=useText();
    const {up,down,estimate}=useStats();
    return <div id="networkStats">
        <p>{t('主连接 RTP 实测','Main connection RTP')} ↑ {speed(up)}　↓ {speed(down)}</p>
        <p>{t('上行带宽估计','Estimated uplink')} {speed(estimate)}</p>
    </div>;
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
