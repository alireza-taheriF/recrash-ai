from reportlab.pdfgen.canvas import Canvas
from reportlab.lib.utils import simpleSplit
c=Canvas('docs/Proposal.pdf',pagesize=(612,792))
for i,title in enumerate(['What can one camera recover?','A controlled evaluation plan']):
 def label(x,y,t,size=11,font='Helvetica',color='#26394e'):
  c.setFillColor(color);c.setFont(font,size);c.drawString(x,y,t)
 label(48,740,'RECRASH AI     /     INDEPENDENT RESEARCH PROPOSAL                                      0'+str(i+1),11,'Helvetica-Bold','#007aa6')
 label(48,680,title,30,'Helvetica-Bold')
 label(48,649,'Alireza Taheri   |   M.Sc. Student in Artificial Intelligence   |   Shahrood University of Technology')
 y=590
 def section(t,s):
  global y
  label(48,y,t,16,'Helvetica-Bold','#007aa6');y-=26
  for line in simpleSplit(s,'Helvetica',12,503):
   label(48,y,line,12);y-=18
  y-=26
 if not i:
  section('Motivation','A roadside camera can capture a near miss without supplying depth or scale. Investigators need to know when a video supports measurement and when plausible motion is only an illustration. This project asks how reference placement and localization error affect road-plane trajectories from a single fixed view.')
  section('Working instrument','A browser prototype decodes local video and runs YOLOX-Nano on CPU. A separate painted-target detector processes six encoded development scenes. Four road correspondences define a planar transformation. Researchers can inspect sample gaps, edit boxes, compare derivative windows and perturb image coordinates with a seeded sampler.')
  section('Falsifiable hypothesis','For equal image noise, observations outside a compact reference region will have larger median position errors than observations inside a well-distributed reference region. A secondary question is how often empirical speed intervals miss true speed when tracking errors are systematic.')
  section('Scope','The current display uses simplified rigid shapes. Its trajectories are estimates. Braking experiments are conditional on assumed friction and delay. The prototype cannot determine responsibility, injury or impact forces.')
 else:
  section('Development evidence','Using encoded synthetic intersection footage, the color detector returned 118 matched samples of 122 possible at 10 Hz. Mean radial position error was 0.377 m and RMSE was 0.610 m. With partial occlusion, 117 matches gave 0.554 m and 0.806 m respectively. These are development measurements under known affine camera geometry.')
  section('Proposed study','Freeze preprocessing before generating held-out scenes with new seeds and camera poses. Vary resolution, occlusion and sampling rate independently. Compare manually marked contact points with detector proxies. Evaluate on consented stationary-camera captures with surveyed references where available.')
  section('Evaluation and uncertainty','Report missing observations alongside radial error, speed error and identity changes. Compare predicted quantiles to empirical coverage by distance from references. Estimate variability across independent scenes rather than treating adjacent frames as independent experiments.')
  section('Expected contribution','Release reproducible scripts, documented failures and a calibration sensitivity study. Seek methodological feedback on reference survey design and an appropriate independent source of ground truth. Real-world generalization remains open.')
 assert y>40,y
 label(48,35,'Research prototype. Results require independent verification.',10)
 c.showPage()
c.save()
