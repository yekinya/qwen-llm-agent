// osascript -l JavaScript keep-hidden.js <pid> <seconds>
// Keeps the work browser out of the owner's way: whenever its window shows or it takes the focus,
// it is hidden and the app the owner was using gets the focus back. Pages still render and respond.
ObjC.import('AppKit')
function run(argv){
  const pid=+argv[0], until=Date.now()+1000*Math.min(+argv[1]||180,86400)
  const ws=$.NSWorkspace.sharedWorkspace
  const tick=()=>$.NSRunLoop.currentRunLoop.runUntilDate($.NSDate.dateWithTimeIntervalSinceNow(0.03))
  let back=null, seen=false
  while(Date.now()<until){
    const app=$.NSRunningApplication.runningApplicationWithProcessIdentifier(pid)
    if(app.isNil()){if(seen)break;tick();continue}
    seen=true
    const front=ws.frontmostApplication
    if(!front.isNil()&&front.processIdentifier!==pid)back=front
    if(app.isFinishedLaunching&&(!app.hidden||app.active)){
      app.hide
      if(back&&app.active)back.activateWithOptions($.NSApplicationActivateIgnoringOtherApps)
    }
    tick()
  }
  return ''
}
