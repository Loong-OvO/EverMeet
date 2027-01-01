type Reading={pc?:RTCPeerConnection;report?:RTCStatsReport};
interface Link {
    getActivePeerConnection():RTCPeerConnection|undefined;
    isP2PActive():boolean|undefined;
}
interface Network {
    status:'live'|'unknown'|'stale'|'offline';
    type:string|null; path:'P2P'|'JVB'|null;
    upBps:number|null; downBps:number|null; rttMs:number|null;
    availableUpBps:number|null; availableDownBps:number|null;
    sentBytes:number|null;receivedBytes:number|null;
}
declare function createNetwork(seen:WeakSet<RTCPeerConnection>):{
    read(room:Link,tracks:null,trackStats:()=>Promise<never[]>):Promise<Reading>;
    sample(room:Link,reading:Reading|null,tick:number,interrupted:boolean):Network;
};
export default createNetwork;
