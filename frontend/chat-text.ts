// Inline, single-line spans only. Everything else, including URLs, stays literal.
export const marks={strong:'**',em:'*',code:'`'};
export type Mark=keyof typeof marks;
export function parts(text:string){
    const result:{tag:Mark|'span';text:string}[]=[];
    let start=0;
    for(const match of text.matchAll(/\*\*([^*\n]+)\*\*|\*([^*\n]+)\*|`([^`\n]+)`/g)){
        if(match.index>start)result.push({tag:'span',text:text.slice(start,match.index)});
        result.push({tag:match[1]?'strong':match[2]?'em':'code',text:match[1]||match[2]||match[3]});
        start=match.index+match[0].length;
    }
    if(start<text.length)result.push({tag:'span',text:text.slice(start)});
    return result;
}
export function copyable(text:string){
    // Treat URLs as sensitive even when a credential is embedded in the path.
    return !/[:：]\/\/|www\.|(?:token|jwt|password|secret|signature|code|auth|key)\s*[=:]|[?&#]\S+=|\beyJ[\w-]+\./i.test(text.normalize('NFKC').replace(/[\s\u200b-\u200f\ufeff]/g,''));
}
