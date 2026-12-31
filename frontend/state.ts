import {create} from 'zustand';

export interface Prefs {
    language:'zh'|'en';
    mirror:boolean;
    layout:'grid'|'speaker'|'single';
    quality:'balanced'|'document'|'cinema'|'game';
    notify:boolean;
    keys:boolean;
}
type Command=Prefs & {resetView:undefined};
export type Preference = <K extends keyof Command>(key?:K,value?:Command[K])=>Promise<Prefs|null>;
export const useUI=create<Prefs & {fault:boolean}>(()=>({
    language:'zh',mirror:true,keys:true,notify:true,quality:'balanced',layout:'grid',fault:false
}));
let request:Preference;
let revision=0;
export function init(api:Preference) {
    request=api;
    return update();
}
export async function update<K extends keyof Command>(key?:K,value?:Command[K]){
    const id=++revision;
    const data=await request(key,value).catch(()=>null);
    if (id!==revision) return;
    if (!data) { useUI.setState({fault:true});return; }
    document.documentElement.lang=data.language==='en'?'en':'zh-CN';
    document.documentElement.classList.toggle('natural',!data.mirror);
    useUI.setState({...data,fault:false});
}
export function useText(){
    const en=useUI(s=>s.language==='en');
    return (zh:string,english:string)=>en?english:zh;
}
export const el=<T extends HTMLElement=HTMLElement>(id:string)=>document.getElementById(id) as T;
export const dialog=(id:string)=>el<HTMLDialogElement>(id);
