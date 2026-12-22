<div align="center">
  <img src="public/icons/icon-192.png" alt="MoodLens logo" width="96">
  <h1>MoodLens</h1>
  <p>Reads the expression on your face live, inside your browser.<br>No server, no account, and your pictures never leave your device.</p>
  <p>
    <a href="https://moodlens-mu.vercel.app/"><strong>Open MoodLens</strong></a> |
    <a href="https://moodlens-mu.vercel.app/how-it-works/">How it works</a> |
    <a href="https://moodlens-mu.vercel.app/about/">About the project</a>
  </p>
  <img src="public/img/guide/live.webp" alt="MoodLens following a face and updating its seven emotion scores" width="860">
</div>

The face above is not a real person. It is an average of hundreds of FER2013 pictures.

## What it does

- Scores seven expressions: angry, disgust, fear, happy, sad, surprise and neutral.
- Follows your face live, or reads a photo you choose, drop or paste.
- Shows the picture and all seven scores on one phone screen.
- Says what is wrong when the camera is off, blocked, busy or missing, and gives the steps for your browser.
- Drops every score to 0% when there is no face.

MoodLens describes how a face looks, not what a person feels. Don't use it to judge people or make decisions about them.

## The model

A convolutional network with fourteen convolution layers and 2.7 million weights. It learned from [FER2013](https://www.kaggle.com/datasets/deadskull7/fer2013), grey faces of 48 × 48 pixels, with labels combined with [FER+](https://github.com/microsoft/FERPlus), where ten people voted on every picture.

| Part of FER2013 | Used for | Pictures |
| :--- | :--- | ---: |
| Training | Learning, after removing repeats and copies of test pictures | 26,648 |
| PublicTest | Choosing between models | 3,589 |
| PrivateTest | Final test | 3,589 |

Accuracy on PrivateTest, compared with the first MoodLens model (`best_cnn_model.keras`):

| | First model | This model |
| :--- | ---: | ---: |
| Labels from ten voters | 70% | **78%** |
| Labels from ten voters, pictures damaged like a poor webcam's | 43% | **71%** |
| Original FER2013 labels | 68% | 68% |

The two sets of labels disagree on about one picture in three. The webcam damage is simulated: blur, darkness, noise, tilt and movement.

| Emotion | Happy | Surprise | Angry | Sad | Disgust | Fear | Neutral |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Agreement with the voters | 89% | 85% | 77% | 74% | 70% | 70% | 69% |

Disgust has only 33 test pictures, so its figure is rough. Each face is read twice, normal and mirrored, as the site does. The scores are corrected for how rarely some emotions appear in training: without that, neutral reaches 78% but disgust only 48%.

The training code is [training/train.py](training/train.py), and [training/MoodLens_Training_v2.ipynb](training/MoodLens_Training_v2.ipynb) runs it on Kaggle's two free T4 GPUs in about 25 minutes. A Keras copy of the network, without that correction, is [training/moodlens_v2.keras](training/moodlens_v2.keras).

## How it runs in the browser

1. A small [MediaPipe](https://github.com/google-ai-edge/mediapipe) network finds the face and eyes.
2. The face is cut out and framed the way FER2013 pictures are.
3. The emotion network reads it with TensorFlow.js and WebAssembly, in a background worker so the video stays smooth.
4. The first two seconds learn your relaxed face, and live scores are compared with it. On selfies of 19 people this raised right answers from 55% to 63%, though posed fear is nearly always read as surprise.
5. Recent answers are blended so the bars don't flicker.

The weights are a 5.4 MB file of 16-bit numbers, checked against its SHA-256 before use.

## Run it

You need [Node.js](https://nodejs.org) 22 or newer.

```bash
npm install
npm start      # http://localhost:5190
npm run make   # rebuild public/ after changing src/ or site/
npm test
```

| Folder | Content |
| :--- | :--- |
| `src/` | Camera, face framing, model runner and detector page |
| `site/` | Text of each page and the shared layout |
| `public/` | The finished site, exactly as Vercel serves it (`style.css` is edited here) |
| `tools/` | Build script, local server, model converter and icons |
| `training/` | Training code, Kaggle notebook and the trained model |
| `tests/` | Checks for the model, the face framing and the pages |

To publish a retrained model, unzip `moodlens-model.zip` from the notebook, put its `emotion.json` and `emotion.*.bin` in `public/model/`, delete the old `emotion.*.bin`, then run `npm run make`. `tools/export_model.py` made the face detector files and converted the first model.

## Deploy

Import the repository in Vercel and deploy. There is nothing to configure: `vercel.json` points to `public/` and sets the security headers.

## Credits

Made by [Kacem El Amine Latrach](https://kacem-el-amine-latrach.vercel.app/), KacemLabs. The licences of TensorFlow.js, MediaPipe and the fonts are in [public/licenses.txt](public/licenses.txt).
