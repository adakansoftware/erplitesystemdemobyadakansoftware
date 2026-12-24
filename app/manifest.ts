import type { MetadataRoute } from 'next'

export default function manifest(): MetadataRoute.Manifest {
  return {
    name:'Adakan ERP Lite',short_name:'Adakan ERP',lang:'tr',start_url:'/',scope:'/',
    display:'standalone',background_color:'#ffffff',theme_color:'#08756a',
    icons:[{src:'/icon.svg',sizes:'any',type:'image/svg+xml'}],
    shortcuts:[{name:'Stok',url:'/stok'},{name:'Faturalar',url:'/faturalar'}],
  }
}
