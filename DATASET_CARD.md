# Six development clips
The offline generator projects layered 3D polygons under a fixed affine camera into 960 × 540 RGB, 121 frames at 20 Hz. Seeds 0–5 index the examples. The JSON arrays contain seconds and two ordered (X,Y,yaw) triples with a nominal geometric event at four seconds except braking. The abrupt stop is scripted, without collision dynamics. Finite sampling, clipping and occlusion affect observability. See research/generate.py for the road construction and exact piecewise paths. The two painted colors make identity unusually easy. No real footage was cleared for distribution. Import locally licensed clips through Workspace.

[Cityscapes license](https://www.cityscapes-dataset.com/license/) section 4.2 restricts third-party sharing. No Cityscapes content is included.
