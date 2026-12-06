// Geometry is derived from real pattern dimensions, never from preview pixels.
const cm=(v,zero=false)=>v==null||String(v).trim()===""?null:(Number.isFinite(Number(v))&&(zero?Number(v)>=0:Number(v)>0)?Number(v):null);
const round=n=>Math.round(n*1000)/1000;
export function placementSketch(row){
 const w=cm(row.width),h=cm(row.height),gw=cm(row.garmentWidth),gh=cm(row.garmentHeight),dx=cm(row.horizontalOffset,true),dy=cm(row.verticalOffset,true);
 if([w,h,gw,gh,dx,dy].some(v=>v===null))return null;
 let x=null;
 switch(row.horizontal){
 case "CENTER":if(dx===0)x=(gw-w)/2;break;
 case "FROM_CENTER_LEFT":x=gw/2-dx-w;break;
 case "FROM_CENTER_RIGHT":x=gw/2+dx;break;
 case "FROM_LEFT_SEAM":x=dx;break;
 case "FROM_RIGHT_SEAM":x=gw-dx-w;break;
 }
 // Neck, shoulder and pocket origin depends on the actual pattern, not a generic outline.
 const y=["HEM","LEG_HEM"].includes(row.vertical)?gh-dy-h:null;
 if(x===null||x<0||x+w>gw+0.0001||h>gh||y!==null&&(y<0||y+h>gh+0.0001))return null;
 return {x,y,w,h,gw,gh};
}
export function movePlacement(row,direction){
 const g=placementSketch(row);if(!g)return null;
 const step=0.5;
 if(direction==="left"||direction==="right"){
  const x=round(g.x+(direction==="left"?-step:step));
  if(x<0||x+g.w>g.gw+0.0001)return null;
  return {...row,horizontal:"FROM_LEFT_SEAM",horizontalOffset:x};
 }
 if(g.y===null)return null;
 if(direction!=="up"&&direction!=="down")return null;
 const offset=round(Number(row.verticalOffset)+(direction==="up"?step:-step));
 if(offset<0||offset+g.h>g.gh+0.0001)return null;
 return {...row,verticalOffset:offset};
}
export function placementPreset(area,position){
 const common={horizontal:"CENTER",horizontalOffset:0};
 if(area==="FRONT")return position==="CHEST"?{part:"Ön göğüs",vertical:"FRONT_NECK"}:{...common,part:"Ön orta",vertical:"FRONT_NECK"};
 if(area==="BACK"||area==="NECK"||area==="NECK_LABEL")return {...common,part:area==="BACK"?"Arka":"Ense",vertical:"BACK_NECK"};
 if(area.endsWith("_LEG"))return {part:area==="LEFT_LEG"?"Sol paça":"Sağ paça",vertical:"LEG_HEM"};
 if(area.endsWith("_SLEEVE"))return {part:area==="LEFT_SLEEVE"?"Sol kol":"Sağ kol",vertical:"SLEEVE_OPENING"};
 if(area.endsWith("_HEM"))return {...common,part:"Etek ucu",vertical:"HEM"};
 if(area==="POCKET")return {...common,part:"Cep",vertical:"POCKET"};
 return {};
}
