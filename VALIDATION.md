# Encoded synthetic development videos

FFmpeg decoded 480-wide frames sampled at 10 Hz. Absolute radial error and root mean squared radial error in meters are computed on shared timestamps using painted identity and the nominal four references. Each clip offers 122 possible matches. Misses are omitted and partial boxes count. This does not evaluate YOLOX.

| Scene | n | MAE | RMSE |
|---|---:|---:|---:|
| Intersection |118|0.377|0.610|
| Rear end |122|0.145|0.210|
| Sideswipe |122|0.164|0.269|
| Braking |122|0.086|0.091|
| Occluded |117|0.554|0.806|
| Low light |114|0.476|0.550|

No held-out evaluation. No real-world accuracy claim. Browser resampling can differ. The intersection clip produced no YOLOX detections in a four-sample smoke check. A separate local fixture made by repeating the Ultralytics bus.jpg test image produced four bus detections with one ID in four seeks. This static-image check only exercises the pipeline. The fixture is excluded from distribution.

Evaluation now counts each eligible ID and time once. Off-screen targets remain in the denominator. The first valid projected painted observation within 0.1 ms of a 10 Hz reference tick wins. Missing reference matches and unused input rows are reported separately. None of these counts measure neural detection accuracy.
