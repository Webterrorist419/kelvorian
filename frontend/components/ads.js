// SSI is rendered before the page reaches the browser; saving an ad needs no rebuild.
export function adSlot(language,position){
  if(!/^[a-z]{2}$/.test(language)||!['header','categories','results','sidebar','footer'].includes(position))return '';
  return `<!--# include virtual="/_ads/${language}/${position}/" -->`;
}
