// @vitest-environment jsdom
import React from 'react';
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { act, render, waitFor, cleanup } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
const state = vi.hoisted(() => ({
 user:{uid:'owner-read-user'}, language:'en', renderedTitle:null as string|null,
 ui:null as null|((snapshot:unknown)=>void), completion:null as null|((snapshot:unknown)=>void),
 uiError:null as null|((error:unknown)=>void), completionError:null as null|((error:unknown)=>void),
 uiUnsub:vi.fn(), completionUnsub:vi.fn(), throwCompletion:false, refs:[] as unknown[],
}));
// 하루 안내 스위치는 여기서 보는 것이 아니다. 꺼진 것으로 둔다.
vi.mock('../../src/pages/PlanDetailPage/guide/useGuideSwitch', () => ({ useGuideSwitch: () => false }));
vi.mock('@/hooks/useAuth',()=>({useAuth:()=>({user:state.user,loading:false})}));
vi.mock('@/hooks/useLanguage',async()=>{const {default:en}=await import('@/i18n/locales/en.json');return {useLanguage:()=>({languages:['en','ja','zh'],language:state.language,t:en,changeLanguage:vi.fn()})};});
vi.mock('@/hooks/useWishlist',()=>({useWishlist:()=>({toggle:vi.fn(),isWishlisted:()=>false,items:[],loading:false})}));
vi.mock('@/lib/firebase',()=>({db:{}}));
vi.mock('@/lib/firebase-auth',()=>({auth:{get currentUser(){return state.user;}}}));
vi.mock('firebase/firestore',()=>({
 doc:vi.fn(()=>({syntheticRef:true})),getDoc:vi.fn(async()=>({exists:()=>false})),setDoc:vi.fn(),
 onSnapshot:(ref:unknown,optionsOrNext:unknown,nextOrError:unknown,error?:unknown)=>{
  state.refs.push(ref);
  if(typeof optionsOrNext==='function'){
   state.ui=optionsOrNext as typeof state.ui;state.uiError=nextOrError as typeof state.uiError;return state.uiUnsub;
  }
  expect(optionsOrNext).toEqual({includeMetadataChanges:true});
  if(state.throwCompletion)throw new Error('Synthetic completion registration failure');
  state.completion=nextOrError as typeof state.completion;state.completionError=error as typeof state.completionError;return state.completionUnsub;
 }
}));
vi.mock('@/pages/PlanDetailPage/useAutoTranslate',async(original)=>{
 const actual=await original<typeof import('../../src/pages/PlanDetailPage/useAutoTranslate')>();
 return {...actual,useAutoTranslate:(...args:Parameters<typeof actual.useAutoTranslate>)=>{
  state.renderedTitle=String(args[0]?.itinerary?.tour_title||'');return actual.useAutoTranslate(...args);
 }};
});
import PlanDetailPage from '../../src/pages/PlanDetailPage';
import {beginAiPlanNotice,readAiPlanNotices} from '../../src/lib/aiPlanIssuanceNotice';
const planId='owner-read-plan';
const dataFor=(order:string)=>({uid:state.user.uid,planId,status:'ready',input:{paypalOrderId:order,language:'en'},itinerary:{days:[],tour_title:'Original English'},_streaming_in_progress:false});
const snap=(data:unknown,fromCache=false,hasPendingWrites=false)=>({exists:()=>true,data:()=>data,metadata:{fromCache,hasPendingWrites}});
const mount=()=>render(<MemoryRouter initialEntries={['/my-plans/'+planId]}><Routes><Route path="/my-plans/:planId" element={<PlanDetailPage/>}/></Routes></MemoryRouter>);
beforeEach(()=>{
 localStorage.clear();state.user={uid:'owner-read-user'};state.language='en';state.renderedTitle=null;
 state.ui=null;state.completion=null;state.uiError=null;state.completionError=null;state.refs=[];state.throwCompletion=false;
 state.uiUnsub.mockClear();state.completionUnsub.mockClear();
 Object.defineProperty(window,'matchMedia',{configurable:true,value:()=>({matches:false,addEventListener:vi.fn(),removeEventListener:vi.fn()})});
 vi.stubGlobal('fetch',vi.fn(()=>{throw new Error('External request forbidden');}));
});
afterEach(()=>{cleanup();vi.unstubAllGlobals();});
it('fresh metadata owner read settles unknown plan without cache/pending/stale-account release',async()=>{
 const uid=state.user.uid,order='OWNER-READ-ORDER';beginAiPlanNotice(uid,order,'attempt');mount();
 await waitFor(()=>expect(state.completion).toBeTypeOf('function'));expect(state.refs[0]).toBe(state.refs[1]);
 const data=dataFor(order);
 const deliver=async(fromCache:boolean,hasPendingWrites:boolean)=>act(async()=>state.completion?.(snap(data,fromCache,hasPendingWrites)));
 data.status='error';await deliver(false,false);expect(readAiPlanNotices(uid).notices).toHaveLength(1);data.status='ready';
 await deliver(true,false);expect(readAiPlanNotices(uid).notices).toHaveLength(1);
 await deliver(false,true);expect(readAiPlanNotices(uid).notices).toHaveLength(1);
 state.user={uid:'another-user'};await deliver(false,false);expect(readAiPlanNotices(uid).notices).toHaveLength(1);
 state.user={uid};await deliver(false,false);expect(readAiPlanNotices(uid).notices).toHaveLength(0);
 expect(fetch).not.toHaveBeenCalled();
});
it('actual page + real translation keep translated data on metadata settlement and translate real data changes',async()=>{
 const uid=state.user.uid,order='TRANSLATED-ORDER';beginAiPlanNotice(uid,order,'attempt');state.language='ko';
 const translate=vi.fn(async(url:unknown)=>{expect(url).toBe('/api/translate-plan');return new Response(JSON.stringify({data:{translated:{tour_title:'Translated '+translate.mock.calls.length,days:[]},translatorVersion:3}}));});
 vi.stubGlobal('fetch',translate);mount();await waitFor(()=>expect(state.ui).toBeTypeOf('function'));
 const data=dataFor(order);await act(async()=>state.ui?.(snap(data,true,false)));
 await waitFor(()=>expect(state.renderedTitle).toBe('Translated 1'));
 await act(async()=>state.completion?.(snap(data,false,false)));
 expect(state.renderedTitle).toBe('Translated 1');expect(readAiPlanNotices(uid).notices).toHaveLength(0);expect(translate).toHaveBeenCalledTimes(1);
 await act(async()=>state.ui?.(snap({...data,itinerary:{days:[],tour_title:'Changed English'}},false,false)));
 await waitFor(()=>expect(state.renderedTitle).toBe('Translated 2'));expect(translate).toHaveBeenCalledTimes(2);
});
it('both unsubscribed and late completion/UI callbacks are inert after unmount',async()=>{
 const uid=state.user.uid,order='LATE-ORDER';beginAiPlanNotice(uid,order,'attempt');const mounted=mount();
 await waitFor(()=>expect(state.completion).toBeTypeOf('function'));mounted.unmount();
 expect(state.uiUnsub).toHaveBeenCalledTimes(1);expect(state.completionUnsub).toHaveBeenCalledTimes(1);
 await act(async()=>{state.ui?.(snap(dataFor(order)));state.completion?.(snap(dataFor(order)));state.uiError?.({code:'permission-denied'});});
 expect(readAiPlanNotices(uid).notices).toHaveLength(1);expect(fetch).not.toHaveBeenCalled();
});
it('completion permission failure has no fallback; UI permission failure invokes existing fallback exactly once',async()=>{
 const fallback=vi.fn(async()=>new Response(JSON.stringify({ok:false}),{status:403}));vi.stubGlobal('fetch',fallback);mount();
 await waitFor(()=>expect(state.completionError).toBeTypeOf('function'));
 await act(async()=>state.completionError?.({code:'permission-denied'}));expect(fallback).not.toHaveBeenCalled();
 await act(async()=>state.uiError?.({code:'permission-denied'}));expect(fallback).toHaveBeenCalledTimes(1);
});
it('completion registration throw leaves UI listener functional and cleaned up',async()=>{
 state.throwCompletion=true;const mounted=mount();await waitFor(()=>expect(state.ui).toBeTypeOf('function'));
 await act(async()=>state.ui?.(snap(dataFor('REGISTRATION-ORDER'))));expect(state.renderedTitle).toBe('Original English');
 mounted.unmount();expect(state.uiUnsub).toHaveBeenCalledTimes(1);expect(state.completionUnsub).not.toHaveBeenCalled();
});
it('viewing period over: the owner is told why and when, and the request says who is asking',async()=>{
 Object.assign(state.user,{getIdToken:async()=>'made-up'});
 const closed=vi.fn(async()=>new Response(JSON.stringify({ok:false,code:'PLAN_CLOSED',viewUntil:'2027-02-10'}),{status:410}));vi.stubGlobal('fetch',closed);
 const page=mount();await waitFor(()=>expect(state.uiError).toBeTypeOf('function'));
 await act(async()=>state.uiError?.({code:'permission-denied'}));
 const card=await page.findByTestId('plan-detail-closed');
 expect(card.textContent).toContain('Feb 10, 2027 (Korea time)');expect(card.querySelector('a[href="/planner"]')).toBeTruthy();
 expect(closed).toHaveBeenCalledWith('/api/get-plan?planId='+planId,{headers:{Authorization:'Bearer made-up'}});
});
it('a plan already on screen closes when its period is over, and an old plan never does',async()=>{
 const page=mount();await waitFor(()=>expect(state.ui).toBeTypeOf('function'));
 await act(async()=>state.ui?.(snap(dataFor('OLD'))));expect(page.queryByTestId('plan-detail-closed')).toBeNull();
 await act(async()=>state.ui?.(snap({...dataFor('NEW'),viewUntilYmd:'2020-02-10',viewClosesAtMs:Date.parse('2020-02-11T00:00:00+09:00')})));
 expect(page.getByTestId('plan-detail-closed')).toBeTruthy();expect(state.renderedTitle).toBe('');
});
it('a plan left open on screen closes by itself when its period ends',async()=>{
 vi.useFakeTimers({toFake:['setTimeout','clearTimeout','Date'],now:Date.parse('2027-02-10T23:59:00+09:00')});
 try{
  const page=mount();await act(async()=>{});
  await act(async()=>state.ui?.(snap({...dataFor('LEFT'),viewUntilYmd:'2027-02-10',viewClosesAtMs:Date.parse('2027-02-11T00:00:00+09:00')})));
  expect(page.queryByTestId('plan-detail-closed')).toBeNull();
  await act(async()=>{vi.advanceTimersByTime(61_000);});
  expect(page.getByTestId('plan-detail-closed').textContent).toContain('Feb 10, 2027');
 }finally{vi.useRealTimers();}
});
const day=(date:string)=>({day:1,date,title:'Seoul',stops:[{name:'Gyeongbokgung',time:'09:00'}]});
const closedGuestPlan=()=>({...dataFor('DISPUTE'),uid:'some-guest',revisionCredits:2,viewUntilYmd:'2020-02-10',editUntilYmd:'2020-01-10',viewClosesAtMs:1,editClosesAtMs:1,
 itinerary:{tour_title:'Guest trip',days:[day('2020-01-10')]}});
it('the operator still opens a closed guest plan, read only; the same document stays shut for anyone else',async()=>{
 vi.stubGlobal('fetch',vi.fn(async()=>new Response('{}',{status:403})));
 vi.stubGlobal('IntersectionObserver',class{observe(){}unobserve(){}disconnect(){}});
 Object.assign(state.user,{email:'2001leety@gmail.com'});
 try{
  const page=mount();await waitFor(()=>expect(state.ui).toBeTypeOf('function'));
  await act(async()=>state.ui?.(snap(closedGuestPlan())));
  expect(page.getByTestId('plan-operator-view').textContent).toContain('2020년 2월 10일까지');
  expect(state.renderedTitle).toBe('Guest trip');
  expect(page.queryByTestId('plan-detail-closed')).toBeNull();
  expect(page.queryByTestId('plan-revision-ended')).toBeNull();
  expect(page.queryByRole('button',{name:/^edit$/i})).toBeNull();
 }finally{Object.assign(state.user,{email:undefined});}
 cleanup();state.ui=null;
 const other=mount();await waitFor(()=>expect(state.ui).toBeTypeOf('function'));
 await act(async()=>state.ui?.(snap(closedGuestPlan())));
 expect(other.queryByTestId('plan-operator-view')).toBeNull();expect(state.renderedTitle).toBe('');
});
