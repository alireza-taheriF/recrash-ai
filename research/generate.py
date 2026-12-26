from PIL import Image,ImageDraw
import random,json,subprocess,math,numpy as np
W,H=960,540
def p(x,y,z=0):
 return round(480+26*x-15*y),round(270+10*x+18*y-22*z)
for k in range(6):
 random.seed(k)
 im=Image.new('RGB',(W,H),'#909664')
 d=ImageDraw.Draw(im)
 def poly(a,c):d.polygon([p(*i) for i in a],c)
 def rect(x,y,w,h,c):poly([(x,y),(x+w,y),(x+w,y+h),(x,y+h)],c)
 for r,c in [(8,'#676962'),(7.9,'#c7c3b4'),(6.3,'#555555'),(6.2,'#dcd7ca'),(6,'#616467')]:
  rect(-50,-r,100,r*2,c);rect(-r,-50,r*2,100,c)
 for i in range(-40,40):
  if abs(i)<7:continue
  for a in [-.11,.11,5.6,-5.7,-3,3]:
   if abs(a)==3 and i%3:continue
   c='#efbe65' if abs(a)<1 else '#deded4'
   rect(i,a,1.1,.09,c);rect(a,i,.09,1.1,c)
 for s in [-8,7]:
  for j in np.arange(-5.4,5.5,.85):
   rect(s,j,1,.46,'#deded7');rect(j,s,.46,1,'#deded7')
 def tree(x,y):
  X,Y=p(x,y)
  for i in range(450):
   a=random.random()*6.28;r=random.random()*65;u=X+r*math.cos(a);v=Y+r*math.sin(a)*.78
   b=random.randrange(25,65)+int((Y-v)*.55)
   d.ellipse((u-9,v-9,u+9,v+9),(b+15,b+38,b))
 for s in [-1,1]:
  for t in [-1,1]:
   for i in [10,14,18]:tree(s*i,t*10);tree(s*10,t*i)
   x,y=7*s,7*t
   d.line([p(x,y),p(x,y,4)],'#37383a',6)
   u,v=p(x,y,4);d.rectangle((u-6,v-12,u+6,v+12),'#171b20');d.ellipse((u-4,v-10,u+4,v-2),'#fb4a36')
 bg=Image.fromarray(np.clip(np.asarray(im).astype(float)+np.random.default_rng(k).normal(0,6,(H,W,1)),0,255).astype('uint8'))
 def car(x,y,a,c):
  def q(u,v,z):return x+u*math.cos(a)-v*math.sin(a),y+v*math.cos(a)+u*math.sin(a),z
  def layer(l,w,z,o=0):return [q(o+i*l,j*w,z) for i,j in [(-1,-1),(1,-1),(1,1),(-1,1)]]
  poly(layer(2.42,1.08,0,.18),'#35383a')
  L=layer(2.24,.94,.18);U=layer(2.24,.94,.82)
  for j in range(4):poly([L[j-1],L[j],U[j],U[j-1]],['#123574','#8e2427'][c])
  paint=['#197aff','#fc3930'][c]
  poly(U,paint);poly(layer(1.63,.88,.84,-.13),'#162533');poly(layer(.97,.73,1.26,-.18),paint)
  for s in [-1,1]:
   poly([q(i,s*j,.86) for i,j in [(2,.4),(2,.85),(2.24,.85),(2.24,.4)]],'#fff4d2')
   for i in [-1.4,1.4]:
    u,v=p(*q(i,s*.94,.25))
    if (s==1)==(a==0):d.ellipse((u-8,v-8,u+8,v+8),'#191d22');d.ellipse((u-4,v-4,u+4,v+4),'#aaaeb1')
 proc=subprocess.Popen(f'ffmpeg -loglevel error -y -f rawvideo -pix_fmt rgb24 -s 960x540 -r 20 -i - -c:v libx264 -threads 2 -pix_fmt yuv420p -movflags faststart public/{k}.mp4'.split(),stdin=subprocess.PIPE)
 truth=[]
 for n in range(121):
  t=n/20;h=min(t-4,0)
  pair=[(1.5-3.18+h*5,1.5,0),(1.5,1.5-3.18+h*4,math.pi/2)]
  if k==1:pair=[(-1.5+h*4,1.5,0),(2.98,1.5,0)]
  if k==2:pair=[(h*4,3.38-h*.55,0),(h*3,1.5,0)]
  if k==3:pair=[(-3-0.8*h*h,1.5,0),(3,1.5,0)]
  im=bg.copy();d=ImageDraw.Draw(im)
  for i,b in enumerate(pair):car(*b,i)
  if k==4:tree(-7,1)
  if k==5:im=im.point(lambda i:i*.45)
  truth.append([t,pair]);proc.stdin.write(im.tobytes())
 proc.stdin.close();assert proc.wait()==0
 json.dump(dict(seed=k,frames=truth,size=[4.48,1.88],contact=None if k==3 else 4),open(f'public/truth{k}.json','w'))
