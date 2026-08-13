import cv2
import numpy as np
import time
import argparse
import sys
from pathlib import Path

# Add project root to path
sys.path.append(str(Path(__file__).resolve().parent.parent))

from config.settings import SEQUENCE_LENGTH, PROCESSED_DIR
from data.preprocessing.pose_extractor import PoseExtractor

SFIX_DIR = PROCESSED_DIR / "sfix_data"

def cv2_message(frame, text, scale=1.0, color=(0, 255, 0), pos=(50, 50)):
    cv2.putText(frame, text, pos, cv2.FONT_HERSHEY_SIMPLEX, scale, color, 2, cv2.LINE_AA)

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("word", help="The word to record a special fix clip for")
    args = parser.parse_args()

    word = args.word.lower().strip()
    word_dir = SFIX_DIR / word
    
    extractor = PoseExtractor()
    extractor.start()
    
    cap = cv2.VideoCapture(0)
    if not cap.isOpened():
        print("Error: Could not open camera.")
        return

    print(f"=================================================")
    print(f"  🎥 Special Fix Recorder for: '{word}'")
    print(f"=================================================")
    print("  Press [SPACE] to start recording 30 frames.")
    print("  Press [Q] to quit without saving.")
    
    recording = False
    frames_recorded = 0
    clip_data = []
    
    while True:
        ret, frame = cap.read()
        if not ret:
            break
            
        frame = cv2.flip(frame, 1)
        annotated, landmarks = extractor.draw_landmarks(frame)
        frame = annotated
        
        if recording:
            clip_data.append(landmarks)
            frames_recorded += 1
            
            # Progress bar
            progress = int((frames_recorded / SEQUENCE_LENGTH) * 20)
            bar = "█" * progress + "░" * (20 - progress)
            cv2_message(frame, f"Recording: [{bar}] {frames_recorded}/{SEQUENCE_LENGTH}", 0.7, (0, 0, 255), (20, 50))
            
            if frames_recorded >= SEQUENCE_LENGTH:
                # Done recording!
                word_dir.mkdir(parents=True, exist_ok=True)
                save_path = word_dir / "clip_000.npy"
                np.save(save_path, np.array(clip_data))
                
                # Show success flash
                frame[:] = (0, 255, 0)
                cv2_message(frame, "SAVED!", 2.0, (255, 255, 255), (200, 240))
                cv2.imshow("SFIX Recorder", frame)
                cv2.waitKey(500)
                
                print(f"  ✅ Successfully recorded and saved special clip for '{word}'!")
                print(f"  📁 Saved to: {save_path}")
                break
        else:
            cv2_message(frame, f"Word: {word}", 1.0, (255, 255, 255), (20, 40))
            cv2_message(frame, "Press SPACE to start", 0.7, (0, 255, 255), (20, 80))
            
        cv2.imshow("SFIX Recorder", frame)
        
        key = cv2.waitKey(1) & 0xFF
        if key == ord('q'):
            print("  Cancelled.")
            break
        elif key == 32 and not recording: # SPACE
            recording = True
            print("  🔴 Recording started...")

    cap.release()
    extractor.stop()
    cv2.destroyAllWindows()

if __name__ == "__main__":
    main()
