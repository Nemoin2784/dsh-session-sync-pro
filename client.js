window.__ModuleLoader__.load({
  id: 'dsh-session-sync',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useState, useEffect, useRef, useCallback } = React

    const API = '/session-sync-workbench/api'
    const STYLE_ID = 'dsh-session-sync/workbench-css'
    const CSS = `
.sswb{--sswb-accent:#3b82f6;--sswb-ok:#1f9d6b;--sswb-warn:#d98c1a;--sswb-err:#e05252;display:flex;flex-direction:column;gap:16px;padding:0 24px 28px;max-width:1080px;box-sizing:border-box;color:var(--dsw-alias-label-primary,inherit);font-size:13px;line-height:1.55}
.sswb *{box-sizing:border-box}
.sswb button,.sswb input,.sswb select{font:inherit}
.sswb button:focus-visible,.sswb input:focus-visible,.sswb select:focus-visible,.sswb summary:focus-visible{outline:2px solid var(--sswb-accent);outline-offset:2px}
.sswb-hero{position:relative;overflow:hidden;display:flex;align-items:center;gap:16px;padding:22px 24px;border:1px solid rgba(128,128,128,.22);border-radius:16px;background:linear-gradient(130deg,rgba(59,130,246,.15),rgba(20,184,166,.06) 56%,transparent)}
.sswb-hero::after{content:"";position:absolute;right:-46px;top:-68px;width:210px;height:210px;border-radius:50%;border:28px solid rgba(59,130,246,.07);pointer-events:none}
.sswb-logo{flex:0 0 auto;display:grid;place-items:center;width:48px;height:48px;border-radius:14px;color:#fff;background:linear-gradient(135deg,#3b82f6,#0ea5a4);box-shadow:0 8px 24px rgba(37,99,235,.24)}
.sswb-hero-main{flex:1;min-width:0;position:relative;z-index:1}
.sswb-hero h2{margin:0;font-size:20px;line-height:1.3;font-weight:650;letter-spacing:.01em;color:inherit}
.sswb-hero p{margin:5px 0 0;font-size:12.5px;color:var(--dsw-alias-label-secondary,#888)}
.sswb-hero-tags{display:flex;align-items:center;flex-wrap:wrap;gap:6px;margin-top:8px}
.sswb-tag{display:inline-flex;align-items:center;gap:5px;padding:2px 8px;border-radius:99px;font-size:11px;line-height:1.6;border:1px solid rgba(128,128,128,.25);color:var(--dsw-alias-label-secondary,#888);white-space:nowrap}
.sswb-tag.ok{color:var(--sswb-ok);border-color:rgba(31,157,107,.4);background:rgba(31,157,107,.08)}
.sswb-tag.info{color:#3b82f6;border-color:rgba(59,130,246,.4);background:rgba(59,130,246,.08)}
.sswb-tag.accent{color:#0ea5a4;border-color:rgba(14,165,164,.4);background:rgba(14,165,164,.08)}
.sswb-card{border:1px solid rgba(128,128,128,.24);border-radius:14px;padding:18px 20px;background:rgba(128,128,128,.035)}
.sswb-card-head{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;margin-bottom:14px}
.sswb-card-title{display:flex;align-items:center;gap:9px;margin:0;font-size:14.5px;font-weight:650;color:inherit}
.sswb-step-index{display:inline-grid;place-items:center;width:22px;height:22px;border-radius:7px;font-size:11px;font-weight:650;color:var(--sswb-accent);background:rgba(59,130,246,.12)}
.sswb-card-sub{margin:4px 0 0;font-size:12px;color:var(--dsw-alias-label-secondary,#888);line-height:1.6}
.sswb-progress-top{display:flex;justify-content:space-between;align-items:center;gap:12px;margin-bottom:10px}
.sswb-progress-label{font-size:12px;color:var(--dsw-alias-label-secondary,#888)}
.sswb-progress-count{font-size:12px;font-variant-numeric:tabular-nums;color:var(--sswb-accent);font-weight:600}
.sswb-bar{height:5px;border-radius:99px;background:rgba(128,128,128,.18);overflow:hidden;margin-bottom:14px}
.sswb-bar-fill{height:100%;border-radius:inherit;background:linear-gradient(90deg,#3b82f6,#14b8a6);transition:width .3s ease}
.sswb-steps{display:grid;grid-template-columns:repeat(auto-fit,minmax(155px,1fr));gap:8px}
.sswb-step{display:flex;gap:9px;align-items:flex-start;padding:10px 11px;border-radius:10px;border:1px solid transparent;background:rgba(128,128,128,.055);min-width:0}
.sswb-step.active{border-color:rgba(59,130,246,.35);background:rgba(59,130,246,.07)}
.sswb-step.done .sswb-dot{color:#fff;background:var(--sswb-ok);border-color:var(--sswb-ok)}
.sswb-dot{flex:0 0 auto;display:grid;place-items:center;width:21px;height:21px;border-radius:50%;border:1.5px solid rgba(128,128,128,.4);font-size:10.5px;font-weight:650;color:var(--dsw-alias-label-secondary,#888);margin-top:1px}
.sswb-step.active .sswb-dot{color:var(--sswb-accent);border-color:var(--sswb-accent);background:rgba(59,130,246,.1)}
.sswb-step-title{font-size:12.5px;font-weight:600;line-height:1.45}
.sswb-step-desc{margin-top:1px;font-size:11px;line-height:1.5;color:var(--dsw-alias-label-secondary,#888);overflow-wrap:anywhere}
.sswb-banner{display:flex;gap:10px;align-items:flex-start;padding:12px 15px;border-radius:11px;font-size:12.5px;line-height:1.6;border:1px solid transparent;overflow-wrap:anywhere}
.sswb-banner.ok{color:var(--sswb-ok);background:rgba(31,157,107,.08);border-color:rgba(31,157,107,.28)}
.sswb-banner.error{color:var(--sswb-err);background:rgba(224,82,82,.08);border-color:rgba(224,82,82,.3)}
.sswb-banner.info{color:#3b82f6;background:rgba(59,130,246,.08);border-color:rgba(59,130,246,.25)}
.sswb-banner.warn{color:var(--sswb-warn);background:rgba(217,140,26,.08);border-color:rgba(217,140,26,.3)}
.sswb-banner svg{flex:0 0 auto;margin-top:2px}
.sswb-form{display:grid;grid-template-columns:1fr;gap:14px}
.sswb-field{display:flex;flex-direction:column;gap:6px;min-width:0}
.sswb-field-row{display:grid;grid-template-columns:minmax(0,1fr) minmax(150px,230px);gap:12px}
.sswb-label{display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:12.5px;font-weight:600;color:inherit}
.sswb-label small{font-weight:400;font-size:11px;color:var(--dsw-alias-label-secondary,#888)}
.sswb-input{width:100%;height:36px;padding:0 11px;border-radius:9px;border:1px solid rgba(128,128,128,.32);background:rgba(128,128,128,.065);color:inherit;outline:none;transition:border-color .15s ease,box-shadow .15s ease;font-size:13px;min-width:0}
.sswb-input:hover{border-color:rgba(128,128,128,.5)}
.sswb-input:focus{border-color:var(--sswb-accent);box-shadow:0 0 0 3px rgba(59,130,246,.14)}
.sswb-input::placeholder{color:var(--dsw-alias-label-secondary,#888);opacity:.65}
.sswb-input:disabled{opacity:.55;cursor:not-allowed}
.sswb-help{font-size:11.5px;color:var(--dsw-alias-label-secondary,#888);line-height:1.55;margin:0;overflow-wrap:anywhere}
.sswb-conn-row{display:flex;align-items:center;flex-wrap:wrap;gap:10px}
.sswb-probe-result{display:inline-flex;align-items:center;gap:6px;font-size:12px;min-width:0;overflow-wrap:anywhere}
.sswb-probe-result.ok{color:var(--sswb-ok)}
.sswb-probe-result.fail{color:var(--sswb-err)}
.sswb-details{border-top:1px dashed rgba(128,128,128,.24);padding-top:12px;margin-top:1px}
.sswb-details summary{cursor:pointer;font-size:12.5px;font-weight:600;color:var(--dsw-alias-label-secondary,#888);user-select:none;list-style:none;display:flex;align-items:center;gap:6px;width:fit-content}
.sswb-details summary::-webkit-details-marker{display:none}
.sswb-details summary::before{content:"›";display:inline-block;font-size:15px;line-height:1;transition:transform .15s ease;transform:rotate(0)}
.sswb-details[open] summary::before{transform:rotate(90deg)}
.sswb-details-body{display:grid;gap:12px;margin-top:12px}
.sswb-options{display:grid;grid-template-columns:repeat(auto-fit,minmax(250px,1fr));gap:9px}
.sswb-switch{display:flex;align-items:flex-start;gap:10px;padding:11px 12px;border:1px solid rgba(128,128,128,.22);border-radius:10px;cursor:pointer;background:rgba(128,128,128,.03);position:relative;min-width:0}
.sswb-switch:hover{border-color:rgba(128,128,128,.4)}
.sswb-switch input{position:absolute;opacity:0;width:1px;height:1px;pointer-events:none}
.sswb-track{flex:0 0 auto;width:34px;height:19px;border-radius:99px;background:rgba(128,128,128,.35);position:relative;transition:background .18s ease;margin-top:1px}
.sswb-track::after{content:"";position:absolute;left:2px;top:2px;width:15px;height:15px;border-radius:50%;background:#fff;box-shadow:0 1px 3px rgba(0,0,0,.25);transition:transform .18s ease}
.sswb-switch input:checked+.sswb-track{background:var(--sswb-accent)}
.sswb-switch input:checked+.sswb-track::after{transform:translateX(15px)}
.sswb-switch input:focus-visible+.sswb-track{outline:2px solid var(--sswb-accent);outline-offset:2px}
.sswb-switch-title{font-size:12.5px;font-weight:600;line-height:1.45}
.sswb-switch-desc{font-size:11.5px;color:var(--dsw-alias-label-secondary,#888);line-height:1.5;margin-top:1px}
.sswb-segment{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:12px}
.sswb-seg-btn{display:flex;align-items:center;gap:9px;text-align:left;padding:11px 12px;border-radius:11px;border:1px solid rgba(128,128,128,.26);background:transparent;color:inherit;cursor:pointer;transition:border-color .15s ease,background .15s ease;min-width:0}
.sswb-seg-btn:hover{background:rgba(128,128,128,.07)}
.sswb-seg-btn.on{border-color:var(--sswb-accent);background:rgba(59,130,246,.085);box-shadow:inset 0 0 0 1px rgba(59,130,246,.2)}
.sswb-radio{flex:0 0 auto;display:grid;place-items:center;width:16px;height:16px;border-radius:50%;border:1.5px solid rgba(128,128,128,.5);margin-top:1px}
.sswb-seg-btn.on .sswb-radio{border-color:var(--sswb-accent)}
.sswb-radio::after{content:"";width:8px;height:8px;border-radius:50%;background:var(--sswb-accent);opacity:0;transform:scale(.4);transition:opacity .15s ease,transform .15s ease}
.sswb-seg-btn.on .sswb-radio::after{opacity:1;transform:scale(1)}
.sswb-seg-title{font-size:12.5px;font-weight:600;line-height:1.45}
.sswb-seg-desc{font-size:11px;color:var(--dsw-alias-label-secondary,#888);line-height:1.5}
.sswb-ws-tools{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;margin-bottom:9px}
.sswb-ws-count{font-size:12px;color:var(--dsw-alias-label-secondary,#888);font-variant-numeric:tabular-nums}
.sswb-ws-count strong{color:inherit;font-weight:600}
.sswb-link-btn{border:0;background:transparent;color:var(--sswb-accent);cursor:pointer;font-size:12px;padding:3px 5px;border-radius:5px}
.sswb-link-btn:hover{background:rgba(59,130,246,.1)}
.sswb-link-btn:disabled{opacity:.45;cursor:default}
.sswb-ws-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(235px,1fr));gap:8px;max-height:330px;overflow:auto;padding:1px;scrollbar-width:thin}
.sswb-ws{display:flex;align-items:flex-start;gap:9px;padding:10px 11px;border-radius:10px;border:1px solid rgba(128,128,128,.22);background:rgba(128,128,128,.03);cursor:pointer;min-width:0;transition:border-color .15s ease,background .15s ease}
.sswb-ws:hover{border-color:rgba(128,128,128,.45)}
.sswb-ws.on{border-color:rgba(59,130,246,.42);background:rgba(59,130,246,.065)}
.sswb-ws.disabled{cursor:default;opacity:.9}
.sswb-ws input{flex:0 0 auto;width:15px;height:15px;margin:2px 0 0;accent-color:var(--sswb-accent);cursor:pointer}
.sswb-ws.disabled input{cursor:default}
.sswb-ws-body{flex:1;min-width:0}
.sswb-ws-title{font-size:12.5px;font-weight:600;line-height:1.45;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.sswb-ws-path{font-family:ui-monospace,SFMono-Regular,Consolas,"Liberation Mono",monospace;font-size:10.5px;line-height:1.5;color:var(--dsw-alias-label-secondary,#888);overflow-wrap:anywhere;margin-top:2px}
.sswb-ws-count-badge{flex:0 0 auto;font-size:10.5px;white-space:nowrap;color:var(--dsw-alias-label-secondary,#888);background:rgba(128,128,128,.12);border-radius:99px;padding:1px 7px;line-height:1.6;margin-top:1px}
.sswb-ws-side{flex:0 0 auto;display:flex;flex-direction:column;align-items:flex-end;gap:4px}
.sswb-ws.off{opacity:.62}
.sswb-ws-action{font-size:11px!important;padding:1px 4px!important;white-space:nowrap}
.sswb-link-btn.danger{color:var(--sswb-err)}
.sswb-link-btn.danger:hover{background:rgba(224,82,82,.1)}
.sswb-pull-panel{margin-top:12px;padding:12px 13px;border-radius:11px;border:1px solid rgba(128,128,128,.22);background:rgba(128,128,128,.035);display:grid;gap:11px}
.sswb-pull-title{font-size:12.5px;font-weight:600;display:flex;align-items:center;gap:7px;flex-wrap:wrap}
.sswb-pill{display:inline-flex;align-items:center;padding:2px 7px;border-radius:99px;font-size:10.5px;line-height:1.55;border:1px solid rgba(59,130,246,.35);color:#3b82f6;background:rgba(59,130,246,.08);white-space:nowrap}
.sswb-pill.warn{color:var(--sswb-warn);border-color:rgba(217,140,26,.35);background:rgba(217,140,26,.08)}
.sswb-pill.muted{color:var(--dsw-alias-label-secondary,#888);border-color:rgba(128,128,128,.28);background:rgba(128,128,128,.08)}
.sswb-check-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:7px;max-height:170px;overflow:auto;padding:1px}
.sswb-check{display:flex;align-items:center;gap:8px;padding:7px 9px;border:1px solid rgba(128,128,128,.22);border-radius:9px;font-size:12px;cursor:pointer;min-width:0}
.sswb-check input{flex:0 0 auto;width:14px;height:14px;margin:0;accent-color:var(--sswb-accent)}
.sswb-check span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}
.sswb-session-tools{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-bottom:10px}
.sswb-session-search{flex:1;min-width:190px!important}
.sswb-session-select{flex:0 0 auto;width:auto;max-width:210px}
.sswb-session-list{display:grid;gap:6px;max-height:270px;overflow:auto;padding:1px;scrollbar-width:thin}
.sswb-session-row{display:flex;align-items:center;gap:10px;padding:8px 10px;border-radius:9px;border:1px solid rgba(128,128,128,.2);background:rgba(128,128,128,.025);min-width:0}
.sswb-session-main{flex:1;min-width:0}
.sswb-session-id{font-family:ui-monospace,SFMono-Regular,Consolas,"Liberation Mono",monospace;font-size:11px;line-height:1.5;overflow-wrap:anywhere;user-select:text}
.sswb-session-where{display:flex;align-items:center;flex-wrap:wrap;gap:5px;margin-top:4px}
.sswb-note{display:flex;gap:8px;align-items:flex-start;margin-top:11px;padding:9px 11px;border-radius:9px;background:rgba(14,165,164,.065);border:1px solid rgba(14,165,164,.2);font-size:11.5px;line-height:1.65;color:var(--dsw-alias-label-secondary,#888)}
.sswb-note svg{flex:0 0 auto;margin-top:2px;color:#0ea5a4}
.sswb-actions{display:flex;align-items:center;flex-wrap:wrap;gap:9px;margin-top:16px;padding-top:14px;border-top:1px solid rgba(128,128,128,.18)}
.sswb-actions-spacer{flex:1;min-width:6px}
.sswb-btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;height:34px;padding:0 13px;border-radius:9px;border:1px solid rgba(128,128,128,.32);background:rgba(128,128,128,.055);color:inherit;font-size:12.5px;font-weight:550;cursor:pointer;white-space:nowrap;transition:background .15s ease,border-color .15s ease,filter .15s ease}
.sswb-btn:hover{background:rgba(128,128,128,.13);border-color:rgba(128,128,128,.48)}
.sswb-btn.primary{color:#fff;border-color:transparent;background:linear-gradient(135deg,#3b82f6,#0e91c9);box-shadow:0 4px 12px rgba(37,99,235,.18)}
.sswb-btn.primary:hover{filter:brightness(1.08);background:linear-gradient(135deg,#3b82f6,#0e91c9)}
.sswb-btn.soft{color:#fff;border-color:transparent;background:linear-gradient(135deg,#0ea5a4,#0f9685)}
.sswb-btn.soft:hover{filter:brightness(1.08);background:linear-gradient(135deg,#0ea5a4,#0f9685)}
.sswb-btn.danger{color:#fff;border-color:transparent;background:linear-gradient(135deg,#dc4c4c,#b93838)}
.sswb-btn.danger:hover{filter:brightness(1.08);background:linear-gradient(135deg,#dc4c4c,#b93838)}
.sswb-btn:disabled{opacity:.45;cursor:not-allowed;filter:none!important;box-shadow:none}
.sswb-btn svg{flex:0 0 auto}
.sswb-action-hint{font-size:11.5px;color:var(--dsw-alias-label-secondary,#888);margin-top:8px}
.sswb-sync-actions{display:flex;align-items:center;flex-wrap:wrap;gap:8px}
.sswb-job{margin-top:13px;border-radius:11px;border:1px solid rgba(128,128,128,.22);background:rgba(128,128,128,.04);padding:12px 13px}
.sswb-job-head{display:flex;align-items:center;gap:8px;font-size:12.5px;font-weight:600;flex-wrap:wrap}
.sswb-job-head .sswb-muted{font-weight:400;color:var(--dsw-alias-label-secondary,#888);font-size:11.5px;font-variant-numeric:tabular-nums}
.sswb-job-phase{font-size:12px;color:var(--dsw-alias-label-secondary,#888);margin-top:5px;overflow-wrap:anywhere}
.sswb-spin{animation:sswb-spin 1s linear infinite}
@keyframes sswb-spin{to{transform:rotate(360deg)}}
.sswb-indeterminate{height:3px;border-radius:99px;overflow:hidden;background:rgba(128,128,128,.18);margin-top:9px;position:relative}
.sswb-indeterminate::after{content:"";position:absolute;left:-40%;top:0;width:40%;height:100%;border-radius:inherit;background:linear-gradient(90deg,transparent,#3b82f6,#14b8a6,transparent);animation:sswb-slide 1.4s ease-in-out infinite}
@keyframes sswb-slide{to{left:100%}}
.sswb-job.done{border-color:rgba(31,157,107,.3);background:rgba(31,157,107,.055)}
.sswb-job.failed{border-color:rgba(224,82,82,.3);background:rgba(224,82,82,.06)}
.sswb-job-error{margin-top:7px;font-size:12px;color:var(--sswb-err);overflow-wrap:anywhere}
.sswb-chips{display:flex;flex-wrap:wrap;gap:6px;margin-top:9px}
.sswb-chip{font-size:11.5px;line-height:1.55;padding:2px 8px;border-radius:7px;background:rgba(128,128,128,.12);color:var(--dsw-alias-label-secondary,#888);font-variant-numeric:tabular-nums}
.sswb-warnings{margin:9px 0 0;padding:8px 10px 8px 26px;border-radius:8px;background:rgba(217,140,26,.07);border:1px solid rgba(217,140,26,.22);color:var(--dsw-alias-label-secondary,#888);font-size:11.5px;line-height:1.65;max-height:150px;overflow:auto;overflow-wrap:anywhere}
.sswb-warnings li{margin:1px 0}
.sswb-meta{display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:8px;margin-top:12px}
.sswb-meta-item{padding:9px 11px;border-radius:9px;background:rgba(128,128,128,.055);min-width:0}
.sswb-meta-label{font-size:10.5px;text-transform:uppercase;letter-spacing:.04em;color:var(--dsw-alias-label-secondary,#888)}
.sswb-meta-value{font-size:12px;margin-top:2px;overflow-wrap:anywhere;font-variant-numeric:tabular-nums}
.sswb-muted{color:var(--dsw-alias-label-secondary,#888)}
.sswb-footer{display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap;font-size:11px;color:var(--dsw-alias-label-secondary,#888);padding:0 2px}
.sswb-skeleton{height:112px;border-radius:14px;background:linear-gradient(90deg,rgba(128,128,128,.07),rgba(128,128,128,.14),rgba(128,128,128,.07));background-size:200% 100%;animation:sswb-sheen 1.5s ease infinite}
@keyframes sswb-sheen{to{background-position:-200% 0}}
.sswb-modal-backdrop{position:fixed;inset:0;z-index:80;display:grid;place-items:center;padding:20px;background:rgba(0,0,0,.58);backdrop-filter:blur(2px)}
.sswb-modal{width:min(560px,100%);max-height:min(680px,calc(100vh - 40px));overflow:auto;border-radius:15px;padding:20px 22px;background:#202329;color:#f2f3f5;border:1px solid rgba(255,255,255,.14);box-shadow:0 24px 70px rgba(0,0,0,.45);font-size:13px;line-height:1.6}
.sswb-modal h3{margin:0;font-size:16px;line-height:1.4;font-weight:650}
.sswb-modal p{margin:8px 0 0;color:#b6bcc7;font-size:12.5px}
.sswb-modal .sswb-job{background:rgba(255,255,255,.04);border-color:rgba(255,255,255,.12)}
.sswb-modal .sswb-job.done{background:rgba(31,157,107,.1);border-color:rgba(31,157,107,.35)}
.sswb-modal .sswb-job.failed{background:rgba(224,82,82,.1);border-color:rgba(224,82,82,.35)}
.sswb-modal .sswb-chip{background:rgba(255,255,255,.1);color:#c9ced8}
.sswb-modal .sswb-warnings{color:#d2d5dc}
.sswb-modal .sswb-muted{color:#aeb4bf}
.sswb-modal .sswb-help{color:#b6bcc7}
.sswb-modal .sswb-btn{color:#f2f3f5;border-color:rgba(255,255,255,.2);background:rgba(255,255,255,.06)}
.sswb-modal .sswb-btn.danger{color:#fff;border-color:transparent;background:linear-gradient(135deg,#dc4c4c,#b93838)}
.sswb-modal .sswb-btn.primary{color:#fff;border-color:transparent;background:linear-gradient(135deg,#3b82f6,#0e91c9)}
.sswb-modal .sswb-link-btn{color:#8ab8ff}
.sswb-modal .sswb-link-btn.danger{color:#ff8989}
.sswb-modal-warn{padding:10px 12px;border-radius:9px;margin-top:12px;background:rgba(224,82,82,.1);border:1px solid rgba(224,82,82,.26);color:#ffc0c0;font-size:12px}
@media (max-width:680px){.sswb{padding:0 14px 22px}.sswb-hero{padding:18px}.sswb-hero h2{font-size:18px}.sswb-card{padding:15px}.sswb-field-row{grid-template-columns:1fr}.sswb-segment{grid-template-columns:1fr}.sswb-steps{grid-template-columns:repeat(2,minmax(0,1fr))}}
@media (prefers-reduced-motion:reduce){.sswb *{animation-duration:.001ms!important;transition-duration:.001ms!important}}
`

    function ensureStyle() {
      if (typeof document === 'undefined') return
      let tag = document.querySelector(`style[data-plugin-css="${STYLE_ID}"]`)
      if (tag) return
      tag = document.createElement('style')
      tag.setAttribute('data-plugin-css', STYLE_ID)
      tag.textContent = CSS
      document.head.appendChild(tag)
    }

    function icon(name, size) {
      const s = size || 16
      const paths = {
        check: ['M20 6 9 17l-5-5'],
        arrow: ['M7 7h11l-3-3m3 3-3 3', 'M17 17H6l3 3m-3-3 3-3'],
        cloudDown: ['M12 13v8', 'm8 17 4 4 4-4', 'M20 16.6A5 5 0 0 0 18 7h-1.3A8 8 0 1 0 4 15.3'],
        cloudUp: ['M12 21v-8', 'm8 16 4-4 4 4', 'M20 16.6A5 5 0 0 0 18 7h-1.3A8 8 0 1 0 4 15.3'],
        refresh: ['M20 7v5h-5', 'M4 17v-5h5', 'M6.1 9A7 7 0 0 1 18.3 7.7L20 12M4 12l1.7 4.3A7 7 0 0 0 17.9 15'],
        lock: ['M6 11h12v10H6z', 'M8 11V7a4 4 0 0 1 8 0v4'],
        info: ['M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20Z', 'M12 16v-4', 'M12 8h.01'],
        warn: ['M12 3 2.7 20h18.6L12 3Z', 'M12 9v4', 'M12 17h.01'],
        x: ['M18 6 6 18', 'm6 6 12 12'],
        activity: ['M3 12h4l3-8 4 16 3-8h4'],
        shield: ['M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Z'],
      }
      return h('svg', { width: s, height: s, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.9, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': 'true' }, ...(paths[name] || []).map((d, i) => h('path', { key: i, d })))
    }

    async function getState(signal) {
      const response = await fetch(API, { method: 'GET', credentials: 'same-origin', cache: 'no-store', headers: { Accept: 'application/json' }, signal })
      let data = null
      try { data = await response.json() } catch { /* 非 JSON 通常是服务尚未加载或路由不可用 */ }
      if (!response.ok || !data || data.ok !== true) {
        throw new Error((data && data.error) || `无法读取同步设置（HTTP ${response.status}）`)
      }
      return data
    }

    async function action(name, payload) {
      const response = await fetch(API, {
        method: 'POST', credentials: 'same-origin', cache: 'no-store',
        headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
        body: JSON.stringify(Object.assign({ action: name }, payload || {})),
      })
      let data = null
      try { data = await response.json() } catch { /* handled below */ }
      if (!response.ok || !data) {
        throw new Error((data && data.error) || `请求失败（HTTP ${response.status}）`)
      }
      return data
    }

    function pathKey(value) {
      let s = String(value || '').trim().replace(/\\/g, '/').replace(/\/+$/g, '')
      if (/^[A-Za-z]:\//.test(s) || s.startsWith('//')) s = s.toLowerCase()
      return s
    }

    function isAbsoluteLocal(value) {
      return typeof value === 'string' && (/^[A-Za-z]:[\\/]/.test(value) || value.startsWith('\\\\') || value.startsWith('/'))
    }

    function draftFromConfig(c) {
      return {
        remote: c.remote || '',
        branch: c.branch || 'main',
        gitBin: c.gitBin || 'git',
        repoDir: c.repoDir || '',
        autoPull: c.autoPullOnStart === true,
        autoPush: c.autoPushOnTurnEnd === true,
        importMode: c.importMode || 'all',
        autoFiles: c.syncDeliverables === true,
        mode: c.workspaceSyncMode || 'all',
        paths: Array.isArray(c.workspacePaths) ? c.workspacePaths.slice() : [],
        excluded: Array.isArray(c.workspaceExcludedPaths) ? c.workspaceExcludedPaths.slice() : [],
        pullMode: c.deliverablesPullMode === 'selected' ? 'selected' : 'all',
        pullPaths: Array.isArray(c.deliverablesPullPaths) ? c.deliverablesPullPaths.slice() : [],
      }
    }

    function buildPatch(d) {
      return {
        remote: d.remote.trim(),
        branch: d.branch.trim(),
        gitBin: d.gitBin.trim(),
        repoDir: d.repoDir.trim(),
        autoPullOnStart: d.autoPull === true,
        autoPushOnTurnEnd: d.autoPush === true,
        importMode: d.importMode,
        syncDeliverables: d.autoFiles === true,
        workspaceSyncMode: d.mode,
        workspacePaths: d.paths.slice(),
        workspaceExcludedPaths: d.excluded.slice(),
        deliverablesPullMode: d.pullMode === 'selected' ? 'selected' : 'all',
        deliverablesPullPaths: d.pullPaths.slice(),
      }
    }

    function validateDraft(d, state) {
      if (!d.remote.trim()) return '请填写远端仓库地址'
      if (!/^[A-Za-z0-9._/-]+$/.test(d.branch.trim())) return '分支名只能包含字母、数字、点、下划线、斜杠和短横线'
      if (!d.gitBin.trim()) return '请填写 Git 可执行文件路径'
      if (!isAbsoluteLocal(d.repoDir.trim())) return '同步仓库目录必须是本机绝对路径'
      if (d.mode === 'selected') {
        const forgottenKeys = new Set(state.workspaces.filter(w => w.forgotten).map(w => pathKey(w.path)))
        const known = new Set(state.workspaces.filter(w => !w.forgotten).map(w => pathKey(w.path)))
        for (const p of state.config.workspacePaths || []) {
          if (!forgottenKeys.has(pathKey(p))) known.add(pathKey(p))
        }
        const valid = d.paths.filter(p => known.has(pathKey(p)))
        if (valid.length === 0) return '当前为「仅所选工作区」，请至少保留一个有勾选的工作区'
      } else {
        const excluded = new Set(d.excluded.map(pathKey))
        const uploadable = state.workspaces.filter(w => !w.forgotten && !excluded.has(pathKey(w.path)))
        if (state.workspaces.length > 0 && uploadable.length === 0) {
          return '当前同步范围排除了全部工作区，请至少保留一个允许上传的工作区'
        }
      }
      if (d.pullMode === 'selected') {
        const excluded = new Set(d.excluded.map(pathKey))
        const known = new Set(state.workspaces.filter(w => !w.forgotten && !excluded.has(pathKey(w.path))).map(w => pathKey(w.path)))
        const valid = d.pullPaths.filter(p => known.has(pathKey(p)))
        if (valid.length === 0) return '当前为「仅所选工作区」的文件下拉范围，请至少勾选一个工作区'
      }
      return ''
    }

    function formatTime(ts) {
      if (!Number.isFinite(ts) || ts <= 0) return '尚无记录'
      try {
        return new Intl.DateTimeFormat('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(ts))
      } catch { return new Date(ts).toLocaleString() }
    }

    function elapsed(ms) {
      const n = Math.max(0, Number(ms) || 0)
      if (n < 60000) return `${(n / 1000).toFixed(n < 10000 ? 1 : 0)} 秒`
      return `${Math.floor(n / 60000)} 分 ${Math.floor((n % 60000) / 1000)} 秒`
    }

    function opTitle(op) {
      return op === 'push' ? '推送到远端' : op === 'pull' ? '从远端拉取'
        : op === 'forgetWorkspace' ? '停用工作区同步并清理其他设备' : op === 'forgetSession' ? '彻底删除单个会话的同步' : '检查仓库状态'
    }

    function summaryChips(job) {
      const r = job.result || {}
      const chips = []
      const add = (label, value) => { if (value !== undefined && value !== null) chips.push(`${label} ${value}`) }
      if (job.op === 'status') {
        if (r.branch) add('分支', r.branch)
        add('待推送提交', r.ahead)
        add('待拉取提交', r.behind)
        add('未提交文件', r.dirtyCount)
        if (r.forksCount) add('保留副本', r.forksCount)
        if (r.mergeInProgress) chips.push('合并进行中')
        if (r.archivedFlagged) add('已归档标记', r.archivedFlagged)
        if (r.workspaceFiltered) add('范围外未上传', r.workspaceFiltered)
        if (r.workspaceScopePreserved) add('保留范围外镜像', r.workspaceScopePreserved)
        if (r.workspaceUnknown) add('归属不明已跳过', r.workspaceUnknown)
        if (r.syncDeliverables) add('整工作区文件同步', r.deliverablesWorkspaces || r.deliverablesWorkspaceSkipped ? `${r.deliverablesWorkspaces || 0} 个就绪` : '已启用')
        if (r.deliverablesMirrored) add('待同步文件变更', r.deliverablesMirrored)
        if (r.deliverablesSkippedSensitive) add('已跳过凭据类文件', r.deliverablesSkippedSensitive)
      } else if (job.op === 'push') {
        if (r.head) add('提交', r.head)
        add('新镜像文件', r.mirrored)
        add('镜像删除', r.deleted)
        if (r.forkPruned) add('清理旧副本', r.forkPruned)
        if (r.resurrectSkipped) add('防止复活已跳过', r.resurrectSkipped)
        if (r.skippedSymlinks) add('跳过符号链接', r.skippedSymlinks)
        if (r.workspaceFiltered) add('范围外未上传', r.workspaceFiltered)
        if (r.workspaceScopePreserved) add('保留范围外镜像', r.workspaceScopePreserved)
        if (r.workspaceUnknown) add('归属不明已跳过', r.workspaceUnknown)
        if (r.deliverablesWorkspaces) add('文件同步工作区', r.deliverablesWorkspaces)
        if (r.deliverablesMirrored) add('写入工作区文件', r.deliverablesMirrored)
        if (r.deliverablesDeleted) add('清理远端旧文件', r.deliverablesDeleted)
        if (r.deliverablesSkippedSensitive) add('已跳过凭据类文件', r.deliverablesSkippedSensitive)
        if (r.deliverablesSkippedSymlinks) add('跳过符号链接', r.deliverablesSkippedSymlinks)
      } else {
        if (r.head) add('合并提交', r.head)
        add('直接采用', r.adopted)
        add('追加合并', r.appended)
        if (r.diverged) add('分叉保留双方', r.diverged)
        if (r.forksCount) add('保留副本', r.forksCount)
        add('恢复文件', r.restored)
        if (r.archivedSkipped) add('归档未导入', r.archivedSkipped)
        if (r.liveSkipped) add('活跃会话暂缓', r.liveSkipped)
        if (r.workspaceSkipped) add('范围外未导入', r.workspaceSkipped)
        if (r.workspacePruneSkipped) add('范围外删除保留', r.workspacePruneSkipped)
        if (r.workspaceUnknown) add('归属不明已跳过', r.workspaceUnknown)
        if (r.workspacesCreated) add('自动新建工作区', r.workspacesCreated)
        if (r.sessionsAttached) add('恢复并分组会话', r.sessionsAttached)
        if (r.deliverablesRestored) add('恢复工作区文件', r.deliverablesRestored)
        if (r.deliverablesForks) add('文件冲突副本', r.deliverablesForks)
        if (r.deliverablesMergedForks) add('保留远端文件副本', r.deliverablesMergedForks)
        if (r.deliverablesUnchanged) add('文件已是最新', r.deliverablesUnchanged)
        if (r.deliverablesUnsafe) add('不安全工作区已跳过', r.deliverablesUnsafe)
      }
      if (job.op === 'forgetWorkspace' || job.op === 'forgetSession') {
        add(job.op === 'forgetSession' ? '匹配会话' : '匹配镜像目录', job.op === 'forgetSession' ? (r.matchedSessionIds || []).length : (r.matchedWorkspacesCount ?? 0))
        add('墓碑', r.tombstoneFiles)
        add('清理镜像文件', r.mirrorFilesRemoved)
        add('本地隔离会话', r.quarantinedCount)
        if ((r.keptLive || []).length) add('活跃未清理', r.keptLive.length)
        if (r.apply === true) chips.push(r.pushed ? '墓碑已推送' : '墓碑未推送')
        if (r.head) add('提交', r.head)
      }
      return chips
    }

    function summaryLead(job) {
      const r = job.result || {}
      if (!r.ok) return '操作未完成'
      if (job.op === 'status') {
        if (r.mergeInProgress) return '仓库存在未完成的合并，请先处理冲突副本'
        if (r.ahead > 0 && r.behind > 0) return '本地与远端各有新提交，可先拉取再推送'
        if (r.ahead > 0) return `本地有 ${r.ahead} 个提交尚未推送`
        if (r.behind > 0) return `远端有 ${r.behind} 个提交尚未拉取`
        return r.dirtyCount > 0 ? '工作树有尚未形成提交的变更' : '本地与远端引用一致'
      }
      if (job.op === 'push') {
        const dest = r.remote ? `到 ${r.remote}` : '到远端'
        return `已推送${dest}${r.mirrored ? `，本次写入 ${r.mirrored} 个会话镜像文件` : ''}${r.deliverablesMirrored ? `、${r.deliverablesMirrored} 个工作区文件` : ''}`
      }
      if (job.op === 'forgetWorkspace' || job.op === 'forgetSession') {
        if (r.apply !== true) return r.kind === 'session' ? '仅预演：尚未删除任何同步记录' : '仅预演：尚未停用或推送任何工作区'
        return r.kind === 'session' ? '墓碑已推送；其他设备下次同步时会清理该会话' : '工作区已从同步范围移除；墓碑已推送，其他设备会停止该工作区同步'
      }
      if (r.pulled || r.merged) {
        return `拉取完成${r.restored ? `，已恢复 ${r.restored} 个会话文件` : ''}${r.deliverablesRestored ? `、${r.deliverablesRestored} 个工作区文件` : ''}${r.diverged ? `；${r.diverged} 处内容分叉已保留双方` : ''}`
      }
      return `远端没有新的提交${r.restored ? `，并从镜像补齐 ${r.restored} 个会话文件` : ''}`
    }

    function Section() {
      const [state, setState] = useState(null)
      const [draft, setDraft] = useState(null)
      const [loadError, setLoadError] = useState('')
      const [notice, setNotice] = useState(null)
      const [saving, setSaving] = useState('')
      const [probing, setProbing] = useState(false)
      const [probe, setProbe] = useState(null)
      const [refreshing, setRefreshing] = useState(false)
      const [starting, setStarting] = useState('')
      const [confirming, setConfirming] = useState(null)
      const [sessionQuery, setSessionQuery] = useState('')
      const [sessionWhere, setSessionWhere] = useState('all')
      const draftRef = useRef(null)
      const dirtyRef = useRef(false)
      const stateRef = useRef(null)
      const probeSeq = useRef(0)
      draftRef.current = draft
      stateRef.current = state

      const applyServer = useCallback((data, resetDraft) => {
        setState(data)
        if (resetDraft || !dirtyRef.current) {
          const next = draftFromConfig(data.config)
          setDraft(prev => {
            if (prev && JSON.stringify(prev) === JSON.stringify(next)) return prev
            draftRef.current = next
            return next
          })
          if (resetDraft) dirtyRef.current = false
        }
      }, [])

      useEffect(() => {
        let stopped = false
        let timer = null
        const controller = new AbortController()
        const schedule = (ms) => { if (!stopped) timer = setTimeout(tick, ms) }
        const tick = async () => {
          if (stopped) return
          try {
            const data = await getState(controller.signal)
            if (stopped) return
            applyServer(data, false)
            setLoadError('')
            schedule(data.job && data.job.state === 'running' ? 650 : 2600)
          } catch (error) {
            if (stopped || (error && error.name === 'AbortError')) return
            setLoadError((error && error.message) || '无法连接同步服务')
            schedule(3200)
          }
        }
        void tick()
        return () => { stopped = true; controller.abort(); if (timer) clearTimeout(timer) }
      }, [applyServer])

      const refreshNow = async () => {
        if (refreshing) return
        setRefreshing(true)
        try {
          const data = await getState()
          applyServer(data, false)
          setLoadError('')
        } catch (error) {
          setLoadError((error && error.message) || '无法连接同步服务')
        } finally { setRefreshing(false) }
      }

      if (!state || !draft) {
        return h('div', { className: 'sswb' },
          h('div', { className: 'sswb-hero' },
            h('div', { className: 'sswb-logo' }, icon('arrow', 25)),
            h('div', { className: 'sswb-hero-main' },
              h('h2', null, '会话同步'),
              h('p', null, '在 DeepSeek Harness 设置中完成引导、选择工作区并管理跨设备同步。'))),
          loadError
            ? h('div', { className: 'sswb-banner error', role: 'alert' },
                icon('warn', 16),
                h('div', null, loadError, h('div', { style: { marginTop: '6px', opacity: .85 } }, '请确认 dsh-session-sync 已启用；首次安装本地增强包后需要重启一次 DSH。'),
                  h('button', { type: 'button', className: 'sswb-btn', style: { marginTop: '9px' }, onClick: refreshNow, disabled: refreshing }, icon('refresh', 14), refreshing ? '正在重试…' : '重试连接')))
            : h(React.Fragment, null,
                h('div', { className: 'sswb-skeleton', 'aria-hidden': 'true' }),
                h('div', { className: 'sswb-skeleton', 'aria-hidden': 'true' }),
                h('p', { className: 'sswb-help', role: 'status' }, '正在读取同步配置与工作区列表…')))
      }

      const config = state.config
      const baseline = buildPatch(draftFromConfig(config))
      const dirty = JSON.stringify(buildPatch(draft)) !== JSON.stringify(baseline)
      const savedGitDiffers = draft.gitBin.trim() !== config.gitBin
      const knownWorkspaces = state.workspaces
      const registeredKeys = new Set(knownWorkspaces.map(w => pathKey(w.path)))
      const forgottenKeys = new Set(knownWorkspaces.filter(w => w.forgotten).map(w => pathKey(w.path)))
      const activeWorkspaces = knownWorkspaces.filter(w => !w.forgotten)
      const excludedKeys = new Set(draft.excluded.map(pathKey))
      const orphanPaths = draft.mode === 'selected' ? draft.paths.filter(p => !registeredKeys.has(pathKey(p))) : []
      const excludedOrphanPaths = draft.excluded.filter(p => !registeredKeys.has(pathKey(p)))
      const selectedKeys = new Set(draft.paths.map(pathKey))
      const effectiveUpload = draft.mode === 'all'
        ? activeWorkspaces.filter(w => !excludedKeys.has(pathKey(w.path))).length
        : draft.paths.filter(p => !excludedKeys.has(pathKey(p)) && !forgottenKeys.has(pathKey(p))).length
      const pullCandidates = activeWorkspaces.filter(w => !excludedKeys.has(pathKey(w.path)))
      const pullCandidateKeys = new Set(pullCandidates.map(w => pathKey(w.path)))
      const effectivePullCount = draft.pullMode === 'selected'
        ? draft.pullPaths.filter(p => pullCandidateKeys.has(pathKey(p))).length
        : pullCandidates.length
      const validation = validateDraft(draft, state)
      const basicDone = draft.remote.trim().length > 0 && /^[A-Za-z0-9._/-]+$/.test(draft.branch.trim()) && draft.gitBin.trim().length > 0 && isAbsoluteLocal(draft.repoDir.trim())
      const scopeDone = effectiveUpload > 0 || (draft.mode === 'all' && knownWorkspaces.length === 0)
      const probeValid = !!(probe && probe.kind === 'ok' && probe.token && probe.signature === draft.remote.trim() + '\n' + draft.branch.trim() && !savedGitDiffers)
      const progressDone = state.setupComplete === true || probeValid
      const steps = [
        { title: '连接参数', desc: basicDone ? `分支 ${draft.branch.trim()}` : '填写远端仓库、分支与 Git 路径', done: basicDone },
        { title: '同步范围', desc: scopeDone ? (draft.mode === 'all' ? `允许上传 ${effectiveUpload} 个工作区${excludedKeys.size > 0 ? `（本机停用 ${excludedKeys.size} 个）` : ''}` : `仅所选 ${effectiveUpload} 个工作区`) : '至少选择一个允许上传的工作区', done: scopeDone },
        { title: '连接检测', desc: state.setupComplete ? '配置已通过引导确认' : probeValid ? `已连通 · ${probe.latencyMs} ms` : '检测远端是否可访问', done: progressDone },
        { title: '完成配置', desc: state.setupComplete ? '自动同步与工具按配置工作' : '保存并结束配置引导', done: state.setupComplete === true },
      ]
      const doneCount = steps.filter(s => s.done).length
      const activeIndex = state.setupComplete ? -1 : steps.findIndex(s => !s.done)
      const jobRunning = !!(state.job && state.job.state === 'running')
      const controlsLocked = jobRunning || !!saving || probing || dirty
      const canSaveProgress = dirty && !validation && !saving && !probing
      const canComplete = !state.setupComplete && !validation && probeValid && !saving && !probing
      const canSaveFinal = state.setupComplete && dirty && !validation && !saving && !probing

      const updateDraft = (patch) => {
        dirtyRef.current = true
        if (Object.keys(patch).some(k => k === 'remote' || k === 'branch' || k === 'gitBin')) {
          probeSeq.current += 1
          setProbe(null)
        }
        setNotice(null)
        setDraft(prev => Object.assign({}, prev, patch))
      }

      const selectMode = (mode) => {
        if (mode === draft.mode) return
        probeSeq.current += 1
        setProbe(null)
        setNotice(null)
        dirtyRef.current = true
        if (mode === 'selected') {
          const registered = state.workspaces.filter(w => !w.forgotten).map(w => w.path)
          const forgotten = new Set(state.workspaces.filter(w => w.forgotten).map(w => pathKey(w.path)))
          const remaining = draft.paths.filter(p => !forgotten.has(pathKey(p)))
          const existing = remaining.length > 0 ? remaining : registered
          setDraft(prev => Object.assign({}, prev, { mode, paths: existing.length > 0 ? existing : registered }))
        } else {
          setDraft(prev => Object.assign({}, prev, { mode }))
        }
      }

      const toggleWorkspace = (workspacePath) => {
        const k = pathKey(workspacePath)
        setNotice(null)
        dirtyRef.current = true
        setDraft(prev => {
          const paths = prev.paths.slice()
          const index = paths.findIndex(p => pathKey(p) === k)
          if (index >= 0) paths.splice(index, 1)
          else paths.push(workspacePath)
          return Object.assign({}, prev, { paths })
        })
      }

      const chooseAll = (all) => {
        dirtyRef.current = true
        setNotice(null)
        setDraft(prev => Object.assign({}, prev, { paths: all ? state.workspaces.filter(w => !w.forgotten).map(w => w.path) : [] }))
      }

      const toggleExcluded = (workspacePath) => {
        const k = pathKey(workspacePath)
        dirtyRef.current = true
        setNotice(null)
        setDraft(prev => {
          const excluded = prev.excluded.slice()
          const index = excluded.findIndex(p => pathKey(p) === k)
          if (index >= 0) excluded.splice(index, 1)
          else excluded.push(workspacePath)
          return Object.assign({}, prev, { excluded })
        })
      }

      const togglePullPath = (workspacePath) => {
        const k = pathKey(workspacePath)
        dirtyRef.current = true
        setNotice(null)
        setDraft(prev => {
          const pullPaths = prev.pullPaths.slice()
          const index = pullPaths.findIndex(p => pathKey(p) === k)
          if (index >= 0) pullPaths.splice(index, 1)
          else pullPaths.push(workspacePath)
          return Object.assign({}, prev, { pullPaths })
        })
      }

      const chooseAllPull = (all) => {
        const excluded = new Set(draft.excluded.map(pathKey))
        dirtyRef.current = true
        setNotice(null)
        setDraft(prev => ({
          ...prev,
          pullPaths: all ? state.workspaces.filter(w => !w.forgotten && !excluded.has(pathKey(w.path))).map(w => w.path) : [],
        }))
      }

      const runProbe = async () => {
        if (probing) return
        if (!draft.remote.trim()) { setNotice({ kind: 'error', text: '请先填写远端仓库地址，再检测连接。' }); return }
        if (!/^[A-Za-z0-9._/-]+$/.test(draft.branch.trim())) { setNotice({ kind: 'error', text: '分支名格式不合法，请修正后再检测。' }); return }
        if (savedGitDiffers) { setNotice({ kind: 'error', text: 'Git 可执行文件路径有未保存的修改，请先保存配置，再检测连接。' }); return }
        const seq = ++probeSeq.current
        const signature = draft.remote.trim() + '\n' + draft.branch.trim()
        setProbing(true)
        setProbe(null)
        setNotice(null)
        try {
          const result = await action('probe', { remote: draft.remote.trim(), branch: draft.branch.trim() })
          if (seq !== probeSeq.current) return
          if (result.ok === true) {
            setProbe({ kind: 'ok', token: result.probeToken, latencyMs: result.latencyMs || 0, message: result.message, signature })
          } else {
            setProbe({ kind: 'fail', message: result.error || result.message || '无法访问远端仓库或分支' })
          }
        } catch (error) {
          if (seq === probeSeq.current) setProbe({ kind: 'fail', message: (error && error.message) || '连接检测失败' })
        } finally { setProbing(false) }
      }

      const persist = async (mode) => {
        if (saving) return
        if (validation) { setNotice({ kind: 'error', text: validation }); return }
        if (mode === 'complete' && !probeValid) {
          setNotice({ kind: 'error', text: '请先对当前远端地址和分支成功执行一次连接检测，再完成配置。' })
          return
        }
        setSaving(mode)
        setNotice(null)
        try {
          if (mode === 'complete') {
            const result = await action('complete', { patch: buildPatch(draft), probeToken: probe.token })
            if (!result.ok || !result.completed) throw new Error(result.error || '完成配置失败')
            dirtyRef.current = false
            setProbe(null)
            const fresh = await getState()
            applyServer(fresh, true)
            setNotice({ kind: 'ok', text: '配置已完成。之后可按需在「同步控制台」推送、拉取或检查状态。' })
          } else {
            const result = await action('save', { patch: buildPatch(draft) })
            if (!result.ok || !result.saved) throw new Error(result.error || '保存配置失败')
            dirtyRef.current = false
            const fresh = await getState()
            applyServer(fresh, false)
            setNotice({ kind: 'ok', text: '配置已保存。同步工具、/sync 与自动同步会继续使用同一份配置。' })
          }
        } catch (error) {
          if (mode === 'complete') { probeSeq.current += 1; setProbe(null) }
          setNotice({ kind: 'error', text: (error && error.message) || '保存失败，请稍后重试' })
        } finally { setSaving('') }
      }

      const startJob = async (op, args = {}) => {
        if (starting || jobRunning) return
        if (dirty) { setNotice({ kind: 'error', text: '有尚未保存的修改。同步操作使用已保存的配置，请先保存或刷新放弃修改。' }); return }
        setStarting(op)
        setNotice(null)
        try {
          const result = await action('start', Object.assign({ op }, args))
          if (!result.ok) throw new Error(result.error || '无法启动同步操作')
          if (result.job) setState(prev => Object.assign({}, prev, { job: result.job }))
        } catch (error) {
          setNotice({ kind: 'error', text: (error && error.message) || '无法启动同步操作' })
        } finally { setStarting('') }
      }

      const beginForget = (op, target, label) => {
        if (starting || jobRunning) return
        if (dirty) {
          setNotice({ kind: 'error', text: '有尚未保存的修改。请先保存或恢复已保存配置，再进行彻底清理。' })
          return
        }
        const entry = { op, target, label }
        setConfirming(entry)
        void startJob(op, { target, apply: false })
      }

      const confirmForget = async () => {
        if (!confirming) return
        const entry = confirming
        await startJob(entry.op, { target: entry.target, apply: true })
        setConfirming(null)
      }

      const noticeTone = notice ? (notice.kind === 'ok' ? 'ok' : notice.kind === 'error' ? 'error' : 'info') : ''
      const job = state.job
      const chips = job && job.result ? summaryChips(job) : []
      const warnings = job && job.result && Array.isArray(job.result.warnings) ? job.result.warnings : []

      const connectionCard = h('section', { className: 'sswb-card', 'aria-labelledby': 'sswb-h-connection' },
        h('div', { className: 'sswb-card-head' },
          h('div', null,
            h('h3', { className: 'sswb-card-title', id: 'sswb-h-connection' }, h('span', { className: 'sswb-step-index' }, '1'), '连接与自动化'),
            h('p', { className: 'sswb-card-sub' }, '沿用原插件的 Git 同步引擎；这里的修改只影响本机配置。'))),
        h('div', { className: 'sswb-form' },
          h('div', { className: 'sswb-field-row' },
            h('div', { className: 'sswb-field' },
              h('label', { className: 'sswb-label', htmlFor: 'sswb-remote' }, h('span', null, '远端仓库地址'), h('small', null, 'Git 支持 HTTPS / SSH 地址')),
              h('input', {
                id: 'sswb-remote', className: 'sswb-input', type: 'text', value: draft.remote, spellCheck: false, autoComplete: 'off',
                placeholder: 'https://github.com/你的账号/session-sync.git', 'aria-describedby': 'sswb-remote-help',
                onChange: (e) => updateDraft({ remote: e.target.value }), disabled: !!saving || probing,
              }),
              config.remoteCredentialHidden
                ? h('p', { className: 'sswb-help', id: 'sswb-remote-help' }, '地址中的凭据已打码显示；不修改这一栏就会保留原值，打码内容不会写回。')
                : h('p', { className: 'sswb-help', id: 'sswb-remote-help' }, '插件不会在这里回显或写入新的访问令牌。')),
            h('div', { className: 'sswb-field' },
              h('label', { className: 'sswb-label', htmlFor: 'sswb-branch' }, h('span', null, '同步分支')),
              h('input', {
                id: 'sswb-branch', className: 'sswb-input', type: 'text', value: draft.branch, spellCheck: false, autoComplete: 'off', placeholder: 'main',
                onChange: (e) => updateDraft({ branch: e.target.value }), disabled: !!saving || probing,
              }))),
          h('div', { className: 'sswb-conn-row' },
            h('button', { type: 'button', className: 'sswb-btn', onClick: runProbe, disabled: probing || !!saving || savedGitDiffers, title: savedGitDiffers ? '请先保存 Git 路径修改' : '通过已保存的 Git 检测远端访问' },
              icon(probing ? 'refresh' : 'activity', 14), probing ? '正在检测连接…' : '检测连接'),
            (probing || savedGitDiffers)
              ? h('span', { className: 'sswb-help' }, probing ? '正在查询远端引用，请稍候…' : 'Git 路径已改动，保存后才能正确检测。')
              : null,
            !probing && probe
              ? h('span', { className: 'sswb-probe-result ' + (probe.kind === 'ok' ? 'ok' : 'fail'), role: probe.kind === 'ok' ? 'status' : 'alert' },
                  icon(probe.kind === 'ok' ? 'check' : 'x', 14),
                  probe.kind === 'ok' ? `${probe.message || '连接成功'}${probe.latencyMs ? ` · ${probe.latencyMs} ms` : ''}` : `连接失败：${probe.message}`)
              : null,
            !probing && !probe
              ? h('span', { className: 'sswb-help' }, '只读检测：查询分支是否存在，不提交、不推送。')
              : null),
          h('div', { className: 'sswb-options' },
            h('label', { className: 'sswb-switch' },
              h('input', { type: 'checkbox', checked: draft.autoPush === true, onChange: (e) => updateDraft({ autoPush: e.target.checked }) }),
              h('span', { className: 'sswb-track', 'aria-hidden': 'true' }),
              h('span', null,
                h('span', { className: 'sswb-switch-title', style: { display: 'block' } }, '每轮对话结束后自动推送'),
                h('span', { className: 'sswb-switch-desc', style: { display: 'block' } }, '保留原插件的 autoPushOnTurnEnd；只上传上传范围允许且未在本机停用的工作区。'))),
            h('label', { className: 'sswb-switch' },
              h('input', { type: 'checkbox', checked: draft.autoPull === true, onChange: (e) => updateDraft({ autoPull: e.target.checked }) }),
              h('span', { className: 'sswb-track', 'aria-hidden': 'true' }),
              h('span', null,
                h('span', { className: 'sswb-switch-title', style: { display: 'block' } }, '启动 DSH 时自动拉取'),
                h('span', { className: 'sswb-switch-desc', style: { display: 'block' } }, '保留 autoPullOnStart；接收远端全部允许工作区的会话，不受上传勾选限制。'))),
            h('label', { className: 'sswb-switch' },
              h('input', { type: 'checkbox', checked: draft.autoFiles === true, onChange: (e) => updateDraft({ autoFiles: e.target.checked }) }),
              h('span', { className: 'sswb-track', 'aria-hidden': 'true' }),
              h('span', null,
                h('span', { className: 'sswb-switch-title', style: { display: 'block' } }, '同时同步所选工作区的文件'),
                h('span', { className: 'sswb-switch-desc', style: { display: 'block' } }, '可选（默认关闭）：上传上传范围内的普通项目文件，自动跳过 .git、依赖目录、符号链接和凭据；下载范围在下方独立设置；冲突时保留双方，不覆盖本地不同内容。')))),
          h('div', { className: 'sswb-field', style: { maxWidth: '420px' } },
            h('label', { className: 'sswb-label', htmlFor: 'sswb-import-mode' }, h('span', null, '拉取后的导入策略')),
            h('select', { id: 'sswb-import-mode', className: 'sswb-input', value: draft.importMode, onChange: (e) => updateDraft({ importMode: e.target.value }) },
              h('option', { value: 'all' }, '恢复镜像中的全部会话（包括已归档）'),
              h('option', { value: 'non-archived' }, '只导入未归档会话，归档会话仍留在仓库')),
            h('p', { className: 'sswb-help' }, '导入策略只控制拉取写回，不会把会话从同步仓库中删除。')),
          h('details', { className: 'sswb-details' },
            h('summary', null, '高级设置：Git 路径与本地同步仓库'),
            h('div', { className: 'sswb-details-body' },
              h('div', { className: 'sswb-field' },
                h('label', { className: 'sswb-label', htmlFor: 'sswb-git' }, h('span', null, 'Git 可执行文件')),
                h('input', { id: 'sswb-git', className: 'sswb-input', type: 'text', value: draft.gitBin, spellCheck: false, autoComplete: 'off', onChange: (e) => updateDraft({ gitBin: e.target.value }) }),
                h('p', { className: 'sswb-help' }, '可填写 git 或本机 git.exe 的绝对路径；用于推送、拉取、检查和连接检测。')),
              h('div', { className: 'sswb-field' },
                h('label', { className: 'sswb-label', htmlFor: 'sswb-repo' }, h('span', null, '本地同步仓库目录（repoDir）')),
                h('input', { id: 'sswb-repo', className: 'sswb-input', type: 'text', value: draft.repoDir, spellCheck: false, autoComplete: 'off', onChange: (e) => updateDraft({ repoDir: e.target.value }) }),
                h('p', { className: 'sswb-help' }, '这里存放插件的 Git 镜像，不要与会话存储根目录重叠，也不要手动删除其中的 .git。'))))))

      const scopeCard = h('section', { className: 'sswb-card', 'aria-labelledby': 'sswb-h-scope' },
        h('div', { className: 'sswb-card-head' },
          h('div', null,
            h('h3', { className: 'sswb-card-title', id: 'sswb-h-scope' }, h('span', { className: 'sswb-step-index' }, '2'), '上传范围（只限制上传）'),
            h('p', { className: 'sswb-card-sub' }, '只决定这台电脑哪些工作区可以向外推送；不会限制你能从远端接收哪些工作区的数据。'))),
        h('div', { className: 'sswb-segment', role: 'group', 'aria-label': '工作区同步范围' },
          h('button', { type: 'button', className: 'sswb-seg-btn' + (draft.mode === 'all' ? ' on' : ''), 'aria-pressed': draft.mode === 'all', onClick: () => selectMode('all') },
            h('span', { className: 'sswb-radio', 'aria-hidden': 'true' }),
            h('span', null, h('span', { className: 'sswb-seg-title', style: { display: 'block' } }, '全部允许的工作区'), h('span', { className: 'sswb-seg-desc', style: { display: 'block' } }, '当前与以后新建的工作区都可上传，本机停用的除外'))),
          h('button', { type: 'button', className: 'sswb-seg-btn' + (draft.mode === 'selected' ? ' on' : ''), 'aria-pressed': draft.mode === 'selected', onClick: () => selectMode('selected') },
            h('span', { className: 'sswb-radio', 'aria-hidden': 'true' }),
            h('span', null, h('span', { className: 'sswb-seg-title', style: { display: 'block' } }, '仅上传所选工作区'), h('span', { className: 'sswb-seg-desc', style: { display: 'block' } }, '只上传勾选的工作区，适合隔离私人或临时项目')))),
        draft.mode === 'selected'
          ? h('div', { className: 'sswb-ws-tools' },
              h('span', { className: 'sswb-ws-count' }, '允许上传 ', h('strong', null, String(effectiveUpload)), ` / ${activeWorkspaces.length + orphanPaths.length} 个工作区`),
              h('span', null,
                h('button', { type: 'button', className: 'sswb-link-btn', onClick: () => chooseAll(true), disabled: knownWorkspaces.length === 0 }, '全选当前工作区'),
                h('button', { type: 'button', className: 'sswb-link-btn', onClick: () => chooseAll(false) }, '清空')))
          : h('div', { className: 'sswb-ws-tools' }, h('span', { className: 'sswb-ws-count' }, '当前允许上传 ', h('strong', null, String(effectiveUpload)), ` / ${activeWorkspaces.length} 个工作区；本机已停用 ${excludedKeys.size} 个`)),
        h('div', { className: 'sswb-ws-grid' },
          ...knownWorkspaces.map((w) => {
            const k = pathKey(w.path)
            const isExcluded = excludedKeys.has(k)
            const isOff = isExcluded || w.forgotten === true
            const checked = !isOff && (draft.mode === 'all' ? true : selectedKeys.has(k))
            const actionLocked = !!saving || probing
            return h('div', { key: w.id || w.path, className: 'sswb-ws' + (checked ? ' on' : '') + (draft.mode === 'all' || w.forgotten ? ' disabled' : '') + (isOff ? ' off' : '') },
              h('input', { type: 'checkbox', checked, disabled: draft.mode === 'all' || w.forgotten === true || isExcluded, onChange: () => toggleWorkspace(w.path), 'aria-label': `允许上传工作区 ${w.title || w.path}` }),
              h('span', { className: 'sswb-ws-body' },
                h('span', { className: 'sswb-ws-title', style: { display: 'block' }, title: w.title || w.path }, w.title || w.path),
                w.title && w.title !== w.path ? h('span', { className: 'sswb-ws-path', style: { display: 'block' }, title: w.path }, w.path) : null),
              h('div', { className: 'sswb-ws-side' },
                h('span', { className: 'sswb-ws-count-badge' }, w.forgotten ? '已彻底清理' : isExcluded ? '本机已停用' : `${w.sessionCount} 个会话`),
                w.forgotten
                  ? h('span', { className: 'sswb-muted', style: { fontSize: '10.5px' } }, '同步令牌已移除')
                  : h('span', { style: { display: 'flex', gap: '2px', flexWrap: 'wrap', justifyContent: 'flex-end' } },
                      h('button', { type: 'button', className: 'sswb-link-btn sswb-ws-action', disabled: actionLocked, title: isExcluded ? '恢复此工作区在本机的上传与接收；不会自动影响远端' : '只在这台电脑停止上传和接收此工作区；不推送墓碑，不影响其他设备', onClick: () => toggleExcluded(w.path) }, isExcluded ? '恢复本机同步' : '本机停用'),
                      h('button', { type: 'button', className: 'sswb-link-btn danger sswb-ws-action', disabled: actionLocked, title: '先预演影响，确认后写墓碑并推送，让其他设备也清理此工作区', onClick: () => beginForget('forgetWorkspace', w.key || w.path, w.title || w.path) }, '彻底清理…'))))
          }),
          ...excludedOrphanPaths.map((p) => {
            const k = pathKey(p)
            const actionLocked = !!saving || probing
            return h('div', { key: 'excluded:' + k, className: 'sswb-ws off' },
              h('input', { type: 'checkbox', checked: false, disabled: true, 'aria-label': `历史路径已本机停用 ${p}` }),
              h('span', { className: 'sswb-ws-body' },
                h('span', { className: 'sswb-ws-title', style: { display: 'block' } }, '历史路径（本机已停用）'),
                h('span', { className: 'sswb-ws-path', style: { display: 'block' } }, p)),
              h('div', { className: 'sswb-ws-side' },
                h('span', { className: 'sswb-ws-count-badge' }, '本机已停用'),
                h('button', { type: 'button', className: 'sswb-link-btn sswb-ws-action', disabled: actionLocked, onClick: () => toggleExcluded(p) }, '恢复本机同步')))
          }),
          ...orphanPaths.map((p) => h('label', { key: 'orphan:' + pathKey(p), className: 'sswb-ws on' },
            h('input', { type: 'checkbox', checked: true, onChange: () => toggleWorkspace(p), 'aria-label': `同步历史路径 ${p}` }),
            h('span', { className: 'sswb-ws-body' },
              h('span', { className: 'sswb-ws-title', style: { display: 'block' } }, '历史工作区路径（当前未注册）'),
              h('span', { className: 'sswb-ws-path', style: { display: 'block' } }, p)),
            h('span', { className: 'sswb-ws-count-badge' }, '仅保存的路径'))),
          knownWorkspaces.length === 0 && orphanPaths.length === 0
            ? h('p', { className: 'sswb-help', style: { padding: '10px 2px' } }, 'DSH 目前没有已注册的工作区。可以先使用「全部工作区」，创建新工作区后会自动纳入。')
            : null),
        draft.mode === 'selected' && draft.paths.length === 0
          ? h('p', { className: 'sswb-help', style: { color: 'var(--sswb-warn)', marginTop: '8px' } }, '还没有勾选任何工作区。筛选模式下不会上传；至少选择一个才能保存此上传范围。')
          : effectiveUpload === 0
            ? h('p', { className: 'sswb-help', style: { color: 'var(--sswb-warn)', marginTop: '8px' } }, '当前没有任何允许上传的工作区：只会接收远端数据，不会向外推送本地会话。')
          : null,
        h('div', { className: 'sswb-note' },
          icon('info', 14),
          h('span', null,
            h('strong', { style: { display: 'block', color: 'inherit', fontWeight: 600 } }, '上传与下载相互独立'),
            '未勾选或已在本机停用的工作区不会上传；但它们不妨碍你接收远端其他设备上传的会话。下载默认覆盖全部允许的工作区，缺失的工作区会自动创建并将会话分组。停用仅影响本机；「彻底清理」才会推送墓碑，让其他设备也移除对应同步副本。')))
      const pullCard = h('section', { className: 'sswb-card', 'aria-labelledby': 'sswb-h-pull' },
        h('div', { className: 'sswb-card-head' },
          h('div', null,
            h('h3', { className: 'sswb-card-title', id: 'sswb-h-pull' }, h('span', { className: 'sswb-step-index' }, icon('cloudDown', 13)), '下载与接收范围（独立于上传）'),
            h('p', { className: 'sswb-card-sub' }, '决定这台电脑从远端接收哪些工作区数据；上传勾选不会限制这里的接收范围。'))),
        h('div', { className: 'sswb-pull-panel' },
          h('div', null,
            h('div', { className: 'sswb-pull-title' }, '远端会话 ', h('span', { className: 'sswb-pill' }, '接收全部允许的工作区')),
            h('p', { className: 'sswb-help' }, `本机允许接收 ${pullCandidates.length} 个工作区的远端会话。其他设备上传的会话即使来自你未勾选上传的工作区，也会被拉取、自动创建缺失的工作区并分组；本机停用或已彻底清理的工作区除外。`)),
          h('div', { style: { borderTop: '1px dashed rgba(128,128,128,.24)', paddingTop: '11px' } },
            h('div', { className: 'sswb-pull-title', style: { marginBottom: '8px' } }, '工作区文件 ', h('span', { className: 'sswb-pill' + (draft.autoFiles ? '' : ' warn') }, draft.autoFiles ? `将拉取 ${effectivePullCount} 个工作区` : '文件同步总开关未开启')),
            h('div', { className: 'sswb-segment', role: 'group', 'aria-label': '文件下载范围', style: { marginBottom: '9px' } },
              h('button', { type: 'button', className: 'sswb-seg-btn' + (draft.pullMode !== 'selected' ? ' on' : ''), 'aria-pressed': draft.pullMode !== 'selected', onClick: () => updateDraft({ pullMode: 'all' }) },
                h('span', { className: 'sswb-radio', 'aria-hidden': 'true' }),
                h('span', null, h('span', { className: 'sswb-seg-title', style: { display: 'block' } }, '全部允许的工作区'), h('span', { className: 'sswb-seg-desc', style: { display: 'block' } }, '下载远端所有可用工作区文件，本机停用的除外'))),
              h('button', { type: 'button', className: 'sswb-seg-btn' + (draft.pullMode === 'selected' ? ' on' : ''), 'aria-pressed': draft.pullMode === 'selected', onClick: () => updateDraft({ pullMode: 'selected', ...(effectivePullCount === 0 ? { pullPaths: pullCandidates.map(w => w.path) } : {}) }) },
                h('span', { className: 'sswb-radio', 'aria-hidden': 'true' }),
                h('span', null, h('span', { className: 'sswb-seg-title', style: { display: 'block' } }, '仅所选工作区的文件'), h('span', { className: 'sswb-seg-desc', style: { display: 'block' } }, '只下载勾选工作区的文件；会话仍按上方全部接收')))),
            draft.pullMode === 'selected'
              ? h(React.Fragment, null,
                  h('div', { className: 'sswb-ws-tools' },
                    h('span', { className: 'sswb-ws-count' }, '文件下载 ', h('strong', null, String(effectivePullCount)), ` / ${pullCandidates.length} 个工作区`),
                    h('span', null,
                      h('button', { type: 'button', className: 'sswb-link-btn', onClick: () => chooseAllPull(true), disabled: pullCandidates.length === 0 }, '全选允许的工作区'),
                      h('button', { type: 'button', className: 'sswb-link-btn', onClick: () => chooseAllPull(false) }, '清空'))),
                  h('div', { className: 'sswb-check-grid' },
                    ...pullCandidates.map(w => {
                      const k = pathKey(w.path)
                      const checked = draft.pullPaths.some(p => pathKey(p) === k)
                      return h('label', { key: w.id || w.path, className: 'sswb-check' },
                        h('input', { type: 'checkbox', checked, onChange: () => togglePullPath(w.path), 'aria-label': `下载工作区文件 ${w.title || w.path}` }),
                        h('span', { title: w.path }, w.title || w.path))
                    }),
                    pullCandidates.length === 0 ? h('p', { className: 'sswb-help' }, '没有允许接收的工作区；可先恢复本机停用的工作区。') : null))
              : null,
            h('p', { className: 'sswb-help', style: { marginTop: '8px' } }, draft.autoFiles ? '文件下载是独立范围；它不会改变上面上传勾选，也不会缩窄远端会话的接收。' : '文件同步总开关「同时同步所选工作区的文件」在上方默认关闭；此处可预先设置文件接收范围，开启总开关后生效。'))))

      const managedSessions = Array.isArray(state.managedSessions) ? state.managedSessions : []
      const workspaceByKey = new Map(knownWorkspaces.map(w => [w.key, w]))
      const keyLabel = (key) => {
        const hit = workspaceByKey.get(key)
        return hit ? (hit.title || hit.path) : String(key || '').replace(/^--|--$/g, '') || '未知工作区'
      }
      const managedKeys = [...new Set(managedSessions.flatMap(s => Array.isArray(s.workspaceKeys) ? s.workspaceKeys : []))]
      const sessionFilterKeys = [...new Set([...activeWorkspaces.map(w => w.key), ...managedKeys])].filter(Boolean)
      const sessionNeedle = sessionQuery.trim().toLowerCase()
      const filteredSessions = managedSessions.filter(s => {
        const keys = Array.isArray(s.workspaceKeys) ? s.workspaceKeys : []
        if (sessionWhere !== 'all' && !keys.includes(sessionWhere)) return false
        if (!sessionNeedle) return true
        return s.id.toLowerCase().includes(sessionNeedle) || keys.some(k => k.toLowerCase().includes(sessionNeedle) || keyLabel(k).toLowerCase().includes(sessionNeedle))
      })
      const displayedSessions = filteredSessions.slice(0, 200)
      const sessionActionLocked = !!saving || probing || jobRunning || !!starting
      const sessionsCard = h('section', { className: 'sswb-card', 'aria-labelledby': 'sswb-h-sessions' },
        h('div', { className: 'sswb-card-head' },
          h('div', null,
            h('h3', { className: 'sswb-card-title', id: 'sswb-h-sessions' }, h('span', { className: 'sswb-step-index' }, icon('lock', 13)), '会话清理与单会话删除'),
            h('p', { className: 'sswb-card-sub' }, '管理镜像与本机中已同步的单个会话。这里只列出会话标识与位置，不读取或展示消息正文。'))),
        h('div', { className: 'sswb-session-tools' },
          h('input', { type: 'search', className: 'sswb-input sswb-session-search', value: sessionQuery, placeholder: '搜索会话 ID 或工作区名称', 'aria-label': '搜索已同步会话', onChange: e => setSessionQuery(e.target.value) }),
          h('select', { className: 'sswb-input sswb-session-select', value: sessionWhere, 'aria-label': '按工作区筛选会话', onChange: e => setSessionWhere(e.target.value) },
            h('option', { value: 'all' }, '全部工作区'),
            ...sessionFilterKeys.map(k => h('option', { key: k, value: k }, keyLabel(k))))),
        managedSessions.length === 0
          ? h('p', { className: 'sswb-help' }, '当前还没有可管理的已同步会话。推送后会在这里出现。')
          : displayedSessions.length === 0
            ? h('p', { className: 'sswb-help' }, '没有匹配的会话，请调整搜索词或工作区筛选。')
            : h('div', { className: 'sswb-session-list' },
                ...displayedSessions.map(s => h('div', { key: s.id, className: 'sswb-session-row' },
                  h('div', { className: 'sswb-session-main' },
                    h('div', { className: 'sswb-session-id' }, s.id),
                    h('div', { className: 'sswb-session-where' },
                      s.tombstoned ? h('span', { className: 'sswb-pill muted' }, '已标记清理') : null,
                      s.inMirror ? h('span', { className: 'sswb-pill' }, '远端镜像') : null,
                      s.local ? h('span', { className: 'sswb-pill muted' }, '本机') : null,
                      ...(s.workspaceKeys || []).map(k => h('span', { key: k, className: 'sswb-pill muted', title: k }, keyLabel(k))))),
                  s.tombstoned
                    ? h('span', { className: 'sswb-muted', style: { fontSize: '11px', whiteSpace: 'nowrap' } }, '墓碑已存在')
                    : h('button', { type: 'button', className: 'sswb-link-btn danger sswb-ws-action', disabled: sessionActionLocked, title: '先预演影响，确认后在本机与所有同步设备彻底清理此会话', onClick: () => beginForget('forgetSession', s.id, s.id) }, '删除同步…')))),
        h('div', { className: 'sswb-ws-tools', style: { marginTop: '9px', marginBottom: 0 } },
          h('span', { className: 'sswb-ws-count' }, `共 ${managedSessions.length} 个会话，当前匹配 ${filteredSessions.length} 个`, filteredSessions.length > displayedSessions.length ? `（显示前 ${displayedSessions.length} 个，请搜索缩小范围）` : '')),
        h('p', { className: 'sswb-help', style: { marginTop: '7px' } }, '删除单个会话会写入并推送墓碑：其他设备下次同步时清理该会话，本机副本移入隔离区，仍在运行的活跃会话不会被强行改写。删除前会先自动预演影响，预演不会改动任何数据。'))

      const previewJob = confirming && job && job.op === confirming.op && job.target === confirming.target.slice(0, 512) && job.state === 'done' && job.result ? job : null
      const previewReady = !!(previewJob && previewJob.result.ok === true && previewJob.result.apply === false && !starting && !jobRunning)
      const previewChips = previewJob && previewJob.result ? summaryChips(previewJob) : []
      const previewWarnings = previewJob && previewJob.result && Array.isArray(previewJob.result.warnings) ? previewJob.result.warnings : []
      const forgetModal = confirming
        ? h('div', { className: 'sswb-modal-backdrop', onClick: e => { if (e.target === e.currentTarget && !jobRunning && !starting) setConfirming(null) } },
            h('div', { className: 'sswb-modal', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'sswb-forget-title' },
              h('div', { style: { display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: '12px' } },
                h('div', null,
                  h('h3', { id: 'sswb-forget-title' }, confirming.op === 'forgetSession' ? '彻底删除单个会话的同步？' : '彻底清理这个工作区的同步数据？'),
                  h('p', { style: { marginTop: '4px', wordBreak: 'break-word' } }, confirming.op === 'forgetSession' ? `会话：${confirming.label}` : `工作区：${confirming.label}`)),
                h('button', { type: 'button', className: 'sswb-link-btn', 'aria-label': '关闭', disabled: !!starting || jobRunning, onClick: () => setConfirming(null) }, icon('x', 17))),
              h('div', { className: 'sswb-modal-warn' },
                confirming.op === 'forgetSession'
                  ? '确认后会写入单会话删除墓碑并尝试推送到远端。其他设备下次同步时会清理该会话；本机副本会移入隔离区，仍在运行的活跃会话会保留到关闭后。'
                  : '确认后会写入工作区删除墓碑并尝试推送到远端。其他设备下次同步时会清理该工作区的会话镜像与文件同步副本；本机该工作区的会话副本会移入隔离区，但磁盘上的真实项目文件不会被删除。'),
              previewJob
                ? h('div', { className: 'sswb-job ' + (previewJob.result.ok ? 'done' : 'failed'), role: 'status', style: { marginTop: '12px' } },
                    h('div', { className: 'sswb-job-head' }, h('span', null, '影响预演'), h('span', { className: 'sswb-muted' }, `耗时 ${elapsed(previewJob.durationMs !== undefined ? previewJob.durationMs : previewJob.elapsedMs)}`)),
                    h('div', { style: { marginTop: '6px', fontSize: '12.5px' } }, summaryLead(previewJob)),
                    previewChips.length > 0 ? h('div', { className: 'sswb-chips' }, previewChips.map((c, i) => h('span', { key: i, className: 'sswb-chip' }, c))) : null,
                    previewWarnings.length > 0 ? h('ul', { className: 'sswb-warnings' }, previewWarnings.map((w, i) => h('li', { key: i }, w))) : null)
                : h('p', { role: 'status' }, starting === confirming.op || jobRunning ? '正在预演影响，不会删除或推送任何数据…' : notice && notice.kind === 'error' ? `预演未能启动：${notice.text}` : '正在等待影响预演结果…'),
              h('p', { style: { marginTop: '10px', fontSize: '12px' } }, previewReady ? '预演完成，尚未改动任何数据。请确认上面的影响，再决定是否执行彻底清理。' : '只有预演成功并点击下方红色确认按钮后，才会真正清理并推送墓碑。'),
              h('div', { className: 'sswb-actions' },
                h('button', { type: 'button', className: 'sswb-btn', disabled: !!starting || jobRunning, onClick: () => setConfirming(null) }, '取消'),
                h('span', { className: 'sswb-actions-spacer' }),
                h('button', { type: 'button', className: 'sswb-btn danger', disabled: !previewReady || !!starting || jobRunning, onClick: confirmForget },
                  icon(starting === confirming.op ? 'refresh' : 'warn', 14), starting === confirming.op ? '正在确认执行…' : confirming.op === 'forgetSession' ? '确认删除会话同步' : '确认清理并通知其他设备'))))
        : null
      const scopeDescription = `允许上传 ${effectiveUpload} 个工作区，允许接收 ${pullCandidates.length} 个工作区的会话，允许下拉 ${effectivePullCount} 个工作区的文件`
      return h('div', { className: 'sswb' },
        h('div', { className: 'sswb-hero' },
          h('div', { className: 'sswb-logo' }, icon('arrow', 25)),
          h('div', { className: 'sswb-hero-main' },
            h('h2', null, '会话同步'),
            h('p', null, '在 DeepSeek Harness 内完成配置引导、选择工作区，并追踪每次同步。'),
            h('div', { className: 'sswb-hero-tags' },
              h('span', { className: 'sswb-tag' }, 'dsh-session-sync'),
              state.setupComplete
                ? h('span', { className: 'sswb-tag ok' }, icon('check', 11), '配置已完成')
                : h('span', { className: 'sswb-tag info' }, `引导进行中 · ${doneCount}/4`),
              h('span', { className: 'sswb-tag accent' }, icon('shield', 11), draft.mode === 'all' ? `上传允许的 ${effectiveUpload} 个工作区` : `仅上传所选 ${effectiveUpload} 个工作区`)))),
        loadError ? h('div', { className: 'sswb-banner warn', role: 'status' }, icon('warn', 15), h('span', null, `与服务通信暂时中断：${loadError}。当前显示上次读取的状态。`)) : null,
        h('section', { className: 'sswb-card', 'aria-label': '配置进度' },
          h('div', { className: 'sswb-progress-top' },
            h('span', { className: 'sswb-progress-label' }, '配置进度'),
            h('span', { className: 'sswb-progress-count', 'aria-live': 'polite' }, `${doneCount} / 4 步`)),
          h('div', { className: 'sswb-bar', role: 'progressbar', 'aria-valuemin': 0, 'aria-valuemax': 4, 'aria-valuenow': doneCount, 'aria-label': '配置完成进度' }, h('div', { className: 'sswb-bar-fill', style: { width: `${doneCount * 25}%` } })),
          h('div', { className: 'sswb-steps' },
            ...steps.map((s, i) => h('div', { key: s.title, className: 'sswb-step' + (s.done ? ' done' : i === activeIndex ? ' active' : '') },
              h('span', { className: 'sswb-dot', 'aria-hidden': 'true' }, s.done ? icon('check', 12) : String(i + 1)),
              h('div', { style: { minWidth: 0 } },
                h('div', { className: 'sswb-step-title' }, s.title),
                h('div', { className: 'sswb-step-desc' }, s.desc)))))),
        notice ? h('div', { className: 'sswb-banner ' + noticeTone, role: notice.kind === 'error' ? 'alert' : 'status' }, icon(notice.kind === 'ok' ? 'check' : notice.kind === 'error' ? 'warn' : 'info', 15), h('span', null, notice.text)) : null,
        connectionCard,
        scopeCard,
        pullCard,
        sessionsCard,
        h('section', { className: 'sswb-card', 'aria-label': '保存配置' },
          h('div', { className: 'sswb-card-head', style: { marginBottom: dirty ? '0' : undefined } },
            h('div', null,
              h('h3', { className: 'sswb-card-title' }, '保存与完成'),
              h('p', { className: 'sswb-card-sub' }, config.enabled ? '配置写入当前 DSH profile，并热更新到原同步插件。' : '插件当前未启用；启用后才能使用同步操作。'))),
          !dirty && !state.setupComplete ? h('p', { className: 'sswb-help' }, '当前草稿与已保存配置一致。完成引导前，请先成功检测一次连接。') : null,
          h('div', { className: 'sswb-actions' },
            h('button', { type: 'button', className: 'sswb-btn', disabled: state.setupComplete ? !canSaveFinal : !canSaveProgress, onClick: () => persist('save') },
              saving === 'save' ? icon('refresh', 14) : null, saving === 'save' ? '正在保存…' : state.setupComplete ? '保存修改' : '保存配置进度'),
            !state.setupComplete
              ? h('button', { type: 'button', className: 'sswb-btn primary', disabled: !canComplete, onClick: () => persist('complete') },
                  saving === 'complete' ? icon('refresh', 14) : icon('check', 14), saving === 'complete' ? '正在完成…' : '完成配置')
              : null,
            h('span', { className: 'sswb-actions-spacer' }),
            h('button', { type: 'button', className: 'sswb-btn', onClick: refreshNow, disabled: refreshing }, icon('refresh', 14), refreshing ? '刷新中…' : '刷新状态')),
          !state.setupComplete
            ? h('p', { className: 'sswb-action-hint' },
                validation ? `还差一步：${validation}。`
                  : !probeValid ? (dirty ? '修改尚未保存。可以先保存进度，或直接检测当前填写的远端；检测通过后即可完成配置。' : '点击上方「检测连接」，成功后即可完成配置。')
                  : dirty ? '连接检测已通过。点击「完成配置」会一并保存当前修改。' : '一切就绪，点击「完成配置」结束引导。')
            : dirty ? h('p', { className: 'sswb-action-hint' }, `有未保存的修改：${scopeDescription}。保存后同步操作才会使用新设置。`) : null,
          dirty ? h('div', { className: 'sswb-actions', style: { marginTop: '10px', paddingTop: '10px' } },
            h('span', { className: 'sswb-tag info' }, '有未保存的修改'),
            h('button', { type: 'button', className: 'sswb-link-btn', disabled: !!saving || probing, onClick: () => { dirtyRef.current = false; probeSeq.current += 1; setProbe(null); setNotice(null); setDraft(draftFromConfig(state.config)) } }, '放弃修改并恢复已保存配置')) : null),
        h('section', { className: 'sswb-card', 'aria-labelledby': 'sswb-h-console' },
          h('div', { className: 'sswb-card-head' },
            h('div', null,
              h('h3', { className: 'sswb-card-title', id: 'sswb-h-console' }, h('span', { className: 'sswb-step-index' }, icon('arrow', 13)), '同步控制台'),
              h('p', { className: 'sswb-card-sub' }, state.setupComplete ? '使用已保存的配置手动同步；原插件的 /sync 命令、sync_* 工具和自动模式仍然可用。' : '控制台使用已保存的配置，无需等待引导完成即可操作；/sync 命令、sync_* 工具和自动模式保持原样。'))),
          h('div', { className: 'sswb-sync-actions' },
            h('button', { type: 'button', className: 'sswb-btn soft', onClick: () => startJob('push'), disabled: controlsLocked || !!starting, title: dirty ? '请先保存修改' : jobRunning ? '已有同步任务在运行' : '把上传范围内允许的工作区的会话推送到远端' },
              icon(starting === 'push' ? 'refresh' : 'cloudUp', 15), '推送本地会话'),
            h('button', { type: 'button', className: 'sswb-btn primary', onClick: () => startJob('pull'), disabled: controlsLocked || !!starting, title: dirty ? '请先保存修改' : jobRunning ? '已有同步任务在运行' : '从远端拉取并导入所有允许的工作区，按文件范围恢复文件' },
              icon(starting === 'pull' ? 'refresh' : 'cloudDown', 15), '拉取远端更新'),
            h('button', { type: 'button', className: 'sswb-btn', onClick: () => startJob('status'), disabled: controlsLocked || !!starting, title: dirty ? '请先保存修改' : '生成本地快照并读取仓库状态' },
              icon(starting === 'status' ? 'refresh' : 'activity', 15), '检查仓库状态')),
          dirty ? h('p', { className: 'sswb-action-hint' }, '有未保存的配置修改，同步按钮已暂时锁定；请先保存或放弃修改。') : null,
          jobRunning ? h('p', { className: 'sswb-action-hint', role: 'status' }, '同步任务进行中，界面会自动更新阶段与耗时；请勿关闭 DSH。') : null,
          job
            ? h('div', { className: 'sswb-job ' + (job.state === 'running' ? '' : job.state === 'done' ? 'done' : 'failed'), role: 'status', 'aria-live': 'polite' },
                h('div', { className: 'sswb-job-head' },
                  job.state === 'running'
                    ? h('span', { className: 'sswb-spin', style: { display: 'inline-flex', color: 'var(--sswb-accent)' } }, icon('refresh', 15))
                    : h('span', { style: { display: 'inline-flex', color: job.state === 'done' ? 'var(--sswb-ok)' : 'var(--sswb-err)' } }, icon(job.state === 'done' ? 'check' : 'warn', 15)),
                  h('span', null, opTitle(job.op), job.state === 'running' ? '中' : job.state === 'done' ? '已完成' : '失败'),
                  h('span', { className: 'sswb-muted' }, job.state === 'running' ? `已用时 ${elapsed(job.elapsedMs)}` : `耗时 ${elapsed(job.durationMs !== undefined ? job.durationMs : job.elapsedMs)}`)),
                h('div', { className: 'sswb-job-phase' }, job.phase || (job.state === 'running' ? '正在处理…' : '')),
                job.state === 'running' ? h('div', { className: 'sswb-indeterminate', 'aria-hidden': 'true' }) : null,
                job.state === 'failed' && job.error ? h('div', { className: 'sswb-job-error' }, job.error) : null,
                job.state === 'done' && job.result ? h('div', { style: { marginTop: '7px', fontSize: '12.5px' } }, summaryLead(job)) : null,
                job.result && chips.length > 0
                  ? h('div', { className: 'sswb-chips' }, ...chips.map((c, i) => h('span', { key: i, className: 'sswb-chip' }, c)))
                  : null,
                warnings.length > 0 ? h('ul', { className: 'sswb-warnings', 'aria-label': '同步提示' }, ...warnings.map((w, i) => h('li', { key: i }, w))) : null)
            : h('p', { className: 'sswb-help', style: { marginTop: '11px' } }, '尚未在本次会话中运行同步操作。点击上方按钮开始。'),
          h('div', { className: 'sswb-meta' },
            h('div', { className: 'sswb-meta-item' }, h('div', { className: 'sswb-meta-label' }, '最近推送'), h('div', { className: 'sswb-meta-value' }, formatTime(state.meta.lastPushAt))),
            h('div', { className: 'sswb-meta-item' }, h('div', { className: 'sswb-meta-label' }, '最近拉取'), h('div', { className: 'sswb-meta-value' }, formatTime(state.meta.lastPullAt))),
            h('div', { className: 'sswb-meta-item' }, h('div', { className: 'sswb-meta-label' }, '当前设备标识'), h('div', { className: 'sswb-meta-value' }, state.meta.deviceShort || '尚未生成'))),
          state.meta.lastError ? h('div', { className: 'sswb-banner warn', style: { marginTop: '10px' } }, icon('warn', 15), h('span', null, `插件记录的上次同步错误：${state.meta.lastError}`)) : null),
        h('div', { className: 'sswb-footer' },
            h('span', null, `图形控制台 ${state.workbenchVersion || '1.2.0'} · 本地增强包，沿用 dsh-session-sync ${config.backend || 'git'} 引擎`),
          h('span', null, '配置与同步数据保存在本机；界面不会读取会话正文。')),
        forgetModal)
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        ensureStyle()
        const register = () => ctx.slots.inject('settings.section', () => ctx.slots.register({
          name: 'settings.section',
          id: 'session-sync',
          order: 36,
          label: '会话同步',
        }, Section))
        if (ctx.effect) ctx.effect(register)
        else register()
      },
    }
  },
})
