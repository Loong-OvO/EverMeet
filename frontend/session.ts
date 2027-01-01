import createNetwork from '../app/meeting-network.cjs';
import {create} from 'zustand';

type Network=ReturnType<ReturnType<typeof createNetwork>['sample']>;
type Bytes=number|null;
type Direction='sentBytes'|'receivedBytes';
export interface Snapshot {
    room:string;name:string;link:string;role?:boolean;connected:boolean;start?:number;
    p2p?:boolean;share?:{guest:boolean;sending:boolean;pc?:RTCPeerConnection;key:object};
}
interface Timings {joined:number;ordinary:number;independent:number}
interface Summary extends Timings {
    main?:Network;guest?:Network;current:number;total:Record<Direction,Bytes>;
    meeting?:Omit<Snapshot,'share'>;
}
const initial:Summary={joined:0,ordinary:0,independent:0,current:0,total:{sentBytes:null,receivedBytes:null}};
export const useSummary=create<Summary>(()=>initial);
const add=(a:Bytes,b:Bytes)=>a===null?b:b===null?a:a+b;
const skip=async():Promise<never[]>=>[];

// One lifetime per admitted renderer. Only numeric offsets cross a same-call
// renderer replacement. No raw stats, identifiers or peer objects enter IPC.
export function measure(tracks:(pc?:RTCPeerConnection,report?:RTCStatsReport)=>void,offset?:number[]){
    const seen=new WeakSet<RTCPeerConnection>();
    const main=createNetwork(seen);
    let guest:ReturnType<typeof createNetwork>|undefined;
    let id:object|undefined, sending=false, connected=false, running=true;
    let timer:number, last=performance.now(), current=0;
    const [attendance=0,regular=0,extra=0,up=-1,down=-1]=offset??[];
    let joined=attendance,ordinary=regular,independent=extra;
    const carried={sentBytes:up<0?null:up,receivedBytes:down<0?null:down};
    let previous:Network|undefined;
    async function sample(){
        try {
            const {share,...meeting}=window.controls.summary();
            const tick=performance.now();
            const elapsed=tick-last;
            const live=connected&&meeting.connected&&elapsed>0&&elapsed<=5000;
            if(live)joined+=elapsed;
            if(id!==share?.key){
                if(previous){
                    carried.sentBytes=add(carried.sentBytes,previous.sentBytes);
                    carried.receivedBytes=add(carried.receivedBytes,previous.receivedBytes);
                }
                previous=undefined;
                guest=share?.guest?createNetwork(seen):undefined;
                id=share?.key;
                current=0;
            }else if(live&&sending&&share?.sending){
                current+=elapsed;
                if(share.guest)independent+=elapsed;else ordinary+=elapsed;
            }
            last=tick;
            connected=meeting.connected;
            sending=!!share?.sending;
            const primary={getActivePeerConnection:window.controls.connection,isP2PActive:()=>meeting.p2p};
            const auxiliary={getActivePeerConnection:()=>{
                const now=window.controls.summary().share;
                return now&&now.key===id&&now.pc!==primary.getActivePeerConnection()?now.pc:undefined;
            },isP2PActive:()=>false};
            const [a,b]=await Promise.all([main.read(primary,null,skip),guest?.read(auxiliary,null,skip)]);
            if(!running)return;
            const now=window.controls.summary();
            const network=main.sample(primary,a,tick,!now.connected);
            if(now.connected&&a.pc===primary.getActivePeerConnection())tracks(a.pc,a.report);
            else tracks();
            if(now.share?.key===id)previous=guest?.sample(auxiliary,b??null,tick,!now.connected);
            const total=(key:Direction)=>add(add(carried[key],network[key]),previous?.[key]??null);
            useSummary.setState({main:network,guest:previous,current,joined,ordinary,independent,
                total:{sentBytes:total('sentBytes'),receivedBytes:total('receivedBytes')},meeting});
        } finally {
            if(running)timer=window.setTimeout(sample,1000);
        }
    }
    void sample();
    return ()=>{
        running=false;clearTimeout(timer);tracks();
        const {total}=useSummary.getState();
        window.client.checkpoint([joined,ordinary,independent,total.sentBytes??-1,total.receivedBytes??-1]);
    };
}
