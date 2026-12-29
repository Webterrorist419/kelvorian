import {validateText} from './validator.js';

export function diagnostics(box,source,label,jump,fieldError=false){
  box.replaceChildren();
  box.hidden=!source;
  if(!source)return false;
  const {issues,invalid}=validateText(source);
  const state=fieldError||invalid?'error':issues.length?'warning':'ok';
  box.dataset.state=state;
  const heading=document.createElement('strong');
  heading.textContent=label(fieldError?'fixEditorField':invalid?'errorsFound':issues.length?'checksWarning':'checked');
  box.append(heading);
  for(const issue of issues){
    const button=document.createElement('button');
    button.type='button';
    const where=document.createElement('code');
    where.textContent=issue.path;
    const message=document.createElement('span');
    message.textContent=(issue.warning?'⚠ ':'')+label(issue.key)+(issue.detail?' · '+label('expected')+' '+issue.detail:'');
    const location=document.createElement('small');
    location.textContent=label('checkLine')+' '+issue.line+' · '+label('checkColumn')+' '+issue.column;
    button.append(location,where,message);
    button.onclick=()=>jump(issue);
    box.append(button);
  }
  return invalid;
}

export function selectIssue(area,issue){
  area.focus();
  area.setSelectionRange(issue.offset,issue.offset+issue.length);
  const height=parseFloat(getComputedStyle(area).lineHeight)||20;
  area.scrollTop=Math.max(0,(issue.line-1)*height-area.clientHeight/3);
  area.scrollIntoView({block:'center'});
}
