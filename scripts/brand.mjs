import sharp from 'sharp'
import { mkdir, writeFile, copyFile } from 'node:fs/promises'
import { mark } from '../src/shared/mark.ts'

const assets = 'release/store-assets'
await mkdir(assets, { recursive: true })
await mkdir('public/icons', { recursive: true })
const paths = mark.map(([fill,d]) => '<path fill="'+fill+'" d="'+d+'"/>').join('')
const render = (width,height,body) => sharp(Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 '+width+' '+height+'" width="'+width+'" height="'+height+'">'+body+'</svg>',
), { density: 288 }).resize(width,height).png()
await writeFile('docs/yuanpick.svg', '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">'+paths+'</svg>\n')
for (const px of [16,32,48,128,512]) {
  const inset = px === 128 ? 16 : 0
  const file = 'public/icons/'+px+'.png'
  await render(px,px,'<g transform="translate('+inset+' '+inset+') scale('+((px-2*inset)/64)+')">'+paths+'</g>').toFile(file)
  await copyFile(file,assets+'/yuanpick-'+px+'.png')
}

// A wordless illustration of a chosen landscape. No third-party UI.
function tile(width,height) {
  const center = width/2
  const art = `<defs>
    <linearGradient id="sky" x2=".95" y2="1"><stop stop-color="#201957"/><stop offset="1" stop-color="#5145D8"/></linearGradient>
    <linearGradient id="dawn" x2="0" y2="1"><stop stop-color="#9AB5FF"/><stop offset=".76" stop-color="#FFE1B4"/></linearGradient>
    <clipPath id="scene"><rect x="-123" y="-83" width="246" height="166" rx="20"/></clipPath>
    <g id="photo">
      <rect x="-132" y="-92" width="264" height="184" rx="27" fill="#fff"/>
      <g clip-path="url(#scene)">
        <rect x="-123" y="-83" width="246" height="166" fill="url(#dawn)"/>
        <circle cx="-47" cy="-21" r="30" fill="#FFF5D7"/>
        <path d="M-130 10L-70 -7L-53 6L-21 -12L25 25L77 -24L140 30V95H-130Z" fill="#8276DB"/>
        <path d="M-130 4Q-89 1 -19 53T130 14V95H-130Z" fill="#4E46B8"/>
        <path d="M-130 88Q-53 37 12 25Q60 17 98 -20L130 -12V88Z" fill="#36CDBA"/>
        <path d="M-130 88Q-5 79 110 8L130 5V90Z" fill="#167C86"/>
      </g>
    </g>
    </defs>
    <rect width="${width}" height="${height}" fill="url(#sky)"/>
    <g transform="translate(${center} ${height/2}) scale(${height/280})">
      <g fill="none" stroke="#ded8ff" stroke-width="1" opacity=".2">
        <ellipse rx="321" ry="98" transform="rotate(-20)"/><ellipse rx="365" ry="108" transform="rotate(-20)"/>
        <ellipse rx="409" ry="118" transform="rotate(-20)"/>
      </g>
      <g fill="#FFCD86"><circle cx="-168" cy="73" r="5"/><circle cx="164" cy="-76" r="6"/></g>
      <path fill="#ADFFF3" d="M-164 -88Q-161 -72 -147 -70Q-161 -68 -164 -52Q-167 -68 -181 -70Q-167 -72 -164 -88Z"/>
      <rect width="264" height="184" x="-133" y="-91" fill="#a9a2ff" rx="27" transform="rotate(11)"/>
      <use href="#photo" transform="rotate(-6)"/>
      <g transform="translate(73 22) scale(1.5)"><rect x="-3" y="-3" width="70" height="70" rx="19" fill="white"/>${paths}</g>
    </g>`
  return render(width,height,art.replace('href="#photo"','xmlns:xlink="http://www.w3.org/1999/xlink" xlink:href="#photo"')).removeAlpha()
}
for (const [w,h] of [[440,280],[1400,560]]) await tile(w,h).toFile(assets+'/promo-'+w+'x'+h+'.png')
