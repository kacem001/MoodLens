<p align="center">
  <img src="assets/readme/banner.svg" width="100%" alt="MoodLens by KacemLabs. Reads the expression on your face live, inside your browser. Nothing is uploaded.">
</p>

<p align="center">
  <a href="https://moodlens-mu.vercel.app/"><img src="assets/readme/open.svg" height="46" alt="Open MoodLens"></a>
</p>

<p align="center">
  <a href="https://moodlens-mu.vercel.app/how-it-works/">User guide</a> |
  <a href="https://moodlens-mu.vercel.app/about/">About the project</a> |
  <a href="https://moodlens-mu.vercel.app/privacy/">Privacy</a> |
  <a href="https://moodlens-mu.vercel.app/contact/">Contact</a>
</p>

MoodLens is a website that scores seven facial expressions from your camera or a photo: angry, disgust, fear, happy, sad, surprise and neutral. The neural network runs on your own device, so there is no server, no account and no waiting.

<p align="center">
  <img src="public/img/guide/live.webp" width="100%" alt="MoodLens following a face while its seven scores change from neutral to happy to surprise">
</p>

<p align="center"><sub>This is not a real person. The face is an average of hundreds of FER2013 pictures.</sub></p>

## What it does

- **Live camera or photo.** It follows your face as you move, or reads a picture you choose, drop or paste.
- **Learns your relaxed face.** The first two seconds are compared with everything after, because some people look sad or stern at rest.
- **Made for phones too.** The picture and all seven scores fit on one screen.
- **Clear when something is wrong.** It says if the camera is off, blocked, busy or missing, and shows the steps for your browser.
- **Private by design.** Strict security headers let the page contact its own site only.

> [!IMPORTANT]
> MoodLens describes how a face looks, not what a person feels. Don't use it to judge people or make decisions about them.

## How it works

<table>
  <tr>
    <td width="25%"><img src="public/img/guide/path-1.webp" alt="A camera picture with a frame around the face"></td>
    <td width="25%"><img src="public/img/guide/path-2.webp" alt="The same face at 48 by 48 grey pixels"></td>
    <td width="25%"><img src="public/img/guide/path-3.webp" alt="Sixteen patterns the first layers find in the face"></td>
    <td width="25%"><img src="public/img/guide/path-4.webp" alt="Seven bars, with happy the longest"></td>
  </tr>
  <tr>
    <td valign="top"><b>1. Find the face</b><br>A small MediaPipe network locates the face and eyes.</td>
    <td valign="top"><b>2. Cut it out</b><br>The face becomes 48 × 48 grey pixels.</td>
    <td valign="top"><b>3. Look for patterns</b><br>Fourteen convolution layers turn it into edges, then shapes.</td>
    <td valign="top"><b>4. Give seven scores</b><br>They always add up to 100%.</td>
  </tr>
</table>

Everything runs in a background worker with TensorFlow.js and WebAssembly, so the video stays smooth. The emotion model is a 5.4 MB file, checked against its SHA-256 before use.

## How accurate it is

The network has 2.7 million weights. It learned from 26,648 pictures of [FER2013](https://www.kaggle.com/datasets/deadskull7/fer2013), with labels combined with [FER+](https://github.com/microsoft/FERPlus), where ten people voted on every picture. These are its results on test pictures it never saw:

| | First model | Current model |
| :--- | ---: | ---: |
| Labels from ten voters | 70% | **78%** |
| Same pictures, damaged like a poor webcam's | 43% | **71%** |
| Original FER2013 labels | 68% | 68% |

How often it agrees with the voters on each emotion:

| Happy | Surprise | Angry | Sad | Disgust | Fear | Neutral |
| :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| 89% | 85% | 77% | 74% | 70% | 70% | 69% |

**Real faces are harder.** On selfies where 19 people posed the seven expressions, it was right 63% of the time with the relaxed-face comparison, and 55% without it. Happy, surprise and neutral are the most reliable. Angry and sad are often missed, and posed fear is nearly always read as surprise.

<details>
<summary><b>How this was measured</b></summary>
<br>

- Training used the FER2013 training part after removing repeats and copies of test pictures. PublicTest (3,589 pictures) was used to choose between models, and PrivateTest (3,589) for the results above.
- The second table shows how often the model agrees with the ten voters for each emotion. Disgust has only 33 test pictures, so its figure is rough.
- The webcam damage is simulated: blur, darkness, noise, tilt and movement.
- The two sets of labels disagree on about one picture in three.
- Each face is read twice, normal and mirrored, as the site does.
- Scores are corrected for how rarely some emotions appear in training. Without that, neutral reaches 78% but disgust only 48%.
- The selfie test is small, so its figures are rough too. The selfies are not in this repository.

</details>

## Run it on your computer

You need [Node.js](https://nodejs.org) 22 or newer.

```bash
npm install
npm start
```

Then open http://localhost:5190.

<details>
<summary><b>Change the site or the model</b></summary>
<br>

| Folder | Content |
| :--- | :--- |
| `src/` | Camera, face framing, model runner, lens animation and detector page |
| `site/` | Text of each page and the shared layout |
| `public/` | The finished site, exactly as it is served (`style.css` is edited here) |
| `training/` | Training code, Kaggle notebook and the trained model |
| `tools/` | Build script, local server, model converter, icons and the art of this page |
| `tests/` | Checks for the model, the face framing and the pages |

After a change in `src/` or `site/`, rebuild `public/` and run the tests:

```bash
npm run make
npm test
```

**Publishing:** every push to `main` is deployed by Vercel. `vercel.json` holds the settings and security headers.

**Retraining:** [MoodLens_Training_v2.ipynb](training/MoodLens_Training_v2.ipynb) runs [train.py](training/train.py) on Kaggle's two free T4 GPUs in about 25 minutes. Unzip its `moodlens-model.zip`, put `emotion.json` and `emotion.*.bin` in `public/model/`, delete the old `emotion.*.bin`, then run `npm run make`. [moodlens_v2.keras](training/moodlens_v2.keras) is a Keras copy of the current network, without the correction for rare emotions.

</details>

## Credits

Designed and built by [Kacem El Amine Latrach](https://kacem-el-amine-latrach.vercel.app/) at KacemLabs.

MoodLens uses [TensorFlow.js](https://github.com/tensorflow/tfjs) and [MediaPipe](https://github.com/google-ai-edge/mediapipe) (Apache 2.0), and the Inter and Sora typefaces (SIL Open Font License). Full licences are in [public/licenses.txt](public/licenses.txt).
