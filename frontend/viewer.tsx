import {createRoot} from 'react-dom/client';
import {create} from 'zustand';

interface Viewer {
    name:string;
    scale:number;
    change(step:number):void;
}
declare function require(path:'../app/viewer-preload.cjs'):{
    attach(ui:{start(name:string,change:Viewer['change']):void;zoom(value:number):void}):void;
};
// All controls live in the isolated preload. No IPC or port in the page world.
const useViewer=create<Viewer>(()=>({name:'',scale:0,change:()=>{}}));
function ViewerBar(){
    const {name,scale,change}=useViewer();
    return <>
        <strong dir="auto" id="name" title={name}>{name}</strong>
        <button id="minus" disabled={scale===25} aria-label="缩小" onClick={()=>change(-25)}>−</button>
        <button id="fit" aria-label="适应窗口" onClick={()=>change(0)}>{scale?Math.round(scale)+'%':'适应'}</button>
        <button id="plus" disabled={scale===400} aria-label="放大" onClick={()=>change(25)}>＋</button>
        <button id="close" aria-label="关闭观看窗口" onClick={()=>window.close()}>关闭</button>
    </>;
}
require('../app/viewer-preload.cjs').attach({
    start:(name,change)=>useViewer.setState({name,change}),
    zoom:scale=>useViewer.setState({scale})
});
window.addEventListener('DOMContentLoaded',()=>{
    createRoot(document.querySelector('header')!).render(<ViewerBar/>);
    console.debug('Viewer controls mounted');
},{once:true});
