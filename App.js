import React, { useState, useEffect, useRef } from 'react';
import { StyleSheet, Text, View, TextInput, TouchableOpacity, ScrollView, ActivityIndicator, Alert, Image, Linking, Platform } from 'react-native';
import { WebView } from 'react-native-webview';
import * as ImagePicker from 'expo-image-picker';
import * as DocumentPicker from 'expo-document-picker';
import * as Notifications from 'expo-notifications';
import { initializeApp } from 'firebase/app';
import { initializeAuth, getAuth, getReactNativePersistence, createUserWithEmailAndPassword, signInWithEmailAndPassword, onAuthStateChanged, sendEmailVerification, signOut } from 'firebase/auth';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { getFirestore, doc, setDoc, getDoc, collection, addDoc, getDocs, deleteDoc, query, where, updateDoc, onSnapshot, orderBy } from 'firebase/firestore';
import { firebaseConfig } from './firebase';

// 1. Connect to Firebase
const app = initializeApp(firebaseConfig);

// 2. Initialize Auth with persistent storage (so login survives app restarts)
let auth;
try {
  auth = initializeAuth(app, {
    persistence: getReactNativePersistence(AsyncStorage)
  });
} catch (e) {
  auth = getAuth(app);
}

const db = getFirestore(app);

// --- CLOUDINARY CONFIGURATION ---
const CLOUD_NAME = 'sahu1fsb'; 
const UPLOAD_PRESET = 'guitar_app_unsigned'; 
// --------------------------------

// --- PUSH NOTIFICATION SETUP ---
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: true,
  }),
});

async function ensureAndroidChannel() {
  if (Platform.OS === 'android') {
    try {
      await Notifications.setNotificationChannelAsync('default', {
        name: 'Guitar lessons',
        importance: Notifications.AndroidImportance.HIGH,
        vibrationPattern: [0, 250, 250, 250],
      });
    } catch (e) {
      // Expo Go's sandbox throws an NPE here; harmless. Real builds create it fine.
      console.warn('Notification channel setup skipped (Expo Go):', e.message);
    }
  }
}

async function sendPushNotification(tokens, title, body) {
  const messages = tokens.map(token => ({
    to: token,
    sound: 'default',
    title,
    body,
    data: { data: 'goes here' },
  }));

  const response = await fetch('https://exp.host/--/api/v2/push/send', {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Accept-encoding': 'gzip, deflate',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(messages),
  });
  const result = await response.json();
  console.log('Push response:', result);
  return result;
}

const getYouTubeId = (url) => {
  const regExp = /^.*(youtu.be\/|v\/|u\/\w\/|embed\/|watch\?v=|&v=)([^#&?]*).*/;
  const match = url.match(regExp);
  return (match && match[2].length === 11) ? match[2] : null;
};

const StyledButton = ({ title, onPress, color = '#4f46e5', textColor = '#ffffff', disabled = false }) => (
  <TouchableOpacity 
    onPress={onPress} 
    disabled={disabled}
    style={[styles.button, { backgroundColor: disabled ? '#94a3b8' : color }]}
    activeOpacity={0.8}
  >
    <Text style={[styles.buttonText, { color: textColor }]}>{title}</Text>
  </TouchableOpacity>
);

export default function App() {
  const [view, setView] = useState('login'); 
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [status, setStatus] = useState('');
  const [currentUserId, setCurrentUserId] = useState('');
  const [loading, setLoading] = useState(true);

  // Lesson States
  const [lessonTitle, setLessonTitle] = useState('');
  const [lessonDesc, setLessonDesc] = useState('');
  const [lessonContent, setLessonContent] = useState('');
  const [editingLessonId, setEditingLessonId] = useState(null);
  const [selectedFile, setSelectedFile] = useState(null); 
  const [uploading, setUploading] = useState(false); 

  // Teacher Profile States
  const [profileBio, setProfileBio] = useState('');
  const [profileSocial, setProfileSocial] = useState('');
  const [profilePicUrl, setProfilePicUrl] = useState('');
  const [profilePicFile, setProfilePicFile] = useState(null);
  const [savingProfile, setSavingProfile] = useState(false);

  // Data States
  const [myLessons, setMyLessons] = useState([]);
  const [loadingMyLessons, setLoadingMyLessons] = useState(false);
  const [lessons, setLessons] = useState([]);
  const [loadingLessons, setLoadingLessons] = useState(false);
  const [completedLessonIds, setCompletedLessonIds] = useState([]);
  const [comments, setComments] = useState([]);
  const [commentInputs, setCommentInputs] = useState({}); 
  const [teacherDataMap, setTeacherDataMap] = useState({});

  // --- AUTH STATE LISTENER ---
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      if (user) {
        if (!user.emailVerified) {
          try { await sendEmailVerification(user); } catch (e) {}
          await signOut(auth);
          Alert.alert('Email Not Verified', 'We sent a verification link to your inbox. Please click it and log in again.');
          setLoading(false);
          return;
        }

        setCurrentUserId(user.uid);
        setEmail(user.email);
        
        const docRef = doc(db, 'users', user.uid);
        const docSnap = await getDoc(docRef);
        
        if (docSnap.exists()) {
          const userData = docSnap.data();
          setProfileBio(userData.bio || '');
          setProfileSocial(userData.social || '');
          setProfilePicUrl(userData.profilePic || '');
          setStatus('');

          if (userData.role === 'teacher') {
            setView('teacher-dashboard');
            loadMyLessons(user.uid);
          } else {
            setView('student-dashboard');
            loadProgress(user.uid);
          }
        } else {
          await setDoc(docRef, { email: user.email, role: 'student', createdAt: new Date().toISOString() });
          setStatus('');
          setView('student-dashboard');
          loadProgress(user.uid);
        }
      } else {
        setView('login');
        setCurrentUserId('');
        setEmail('');
      }
      setLoading(false);
    });
    return () => unsubscribe();
  }, []);

  // --- PUSH NOTIFICATION REGISTRATION (Students only) ---
  const registerForPushNotifications = async () => {
    try {
      const { status } = await Notifications.requestPermissionsAsync();
      if (status !== 'granted') {
        Alert.alert('Notifications off', 'Please allow notifications in your phone settings.');
        return;
      }
      await ensureAndroidChannel();
      const token = (await Notifications.getExpoPushTokenAsync()).data;
      await updateDoc(doc(db, 'users', currentUserId), { pushToken: token });
      console.log('Push token saved:', token);
    } catch (e) {
      Alert.alert('Push setup error', e.message);
    }
  };

  useEffect(() => {
    if (view === 'student-dashboard' && currentUserId) {
      registerForPushNotifications();
    }
  }, [view, currentUserId]);

  // --- REAL-TIME LISTENERS ---
  useEffect(() => {
    if (view === 'student-dashboard') {
      setLoadingLessons(true);
      const unsubscribe = onSnapshot(collection(db, 'lessons'), async (snapshot) => {
        const lessonsList = [];
        snapshot.forEach((doc) => lessonsList.push({ id: doc.id, ...doc.data() }));
        setLessons(lessonsList);

        const teacherIds = [...new Set(lessonsList.map(l => l.teacherId).filter(Boolean))];
        const profiles = {};
        for (const tId of teacherIds) {
          const tSnap = await getDoc(doc(db, 'users', tId));
          if (tSnap.exists()) profiles[tId] = tSnap.data();
        }
        setTeacherDataMap(profiles);
        setLoadingLessons(false);
      });
      return () => unsubscribe();
    }
  }, [view]);

  useEffect(() => {
    if (view === 'student-dashboard') {
      const unsubscribe = onSnapshot(
        query(collection(db, 'comments'), orderBy('createdAt', 'desc')),
        (snapshot) => {
          const commentsList = [];
          snapshot.forEach((doc) => commentsList.push({ id: doc.id, ...doc.data() }));
          setComments(commentsList);
        }
      );
      return () => unsubscribe();
    }
  }, [view]);

  const handleLogin = async () => {
    setStatus('Logging in...');
    try {
      await signInWithEmailAndPassword(auth, email, password);
    } catch (error) {
      Alert.alert('Login Failed', 'Invalid email or password.');
      setStatus('');
      setLoading(false);
    }
  };

  const handleRegister = async () => {
    setStatus('Creating account...');
    try {
      const userCredential = await createUserWithEmailAndPassword(auth, email, password);
      const user = userCredential.user;
      await sendEmailVerification(user);
      await setDoc(doc(db, 'users', user.uid), {
        email: email, role: 'student', createdAt: new Date().toISOString()
      });
      await signOut(auth);
      Alert.alert('Success', 'Account created! Check your email to verify, then log in.');
      setStatus('');
      setView('login'); 
    } catch (error) {
      Alert.alert('Error', error.message);
      setStatus('');
    }
  };

  // --- NATIVE FILE PICKERS ---
  const pickProfileImage = async () => {
    let result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ImagePicker.MediaTypeOptions.Images,
      allowsEditing: true,
      aspect: [1, 1],
      quality: 1,
    });
    if (!result.canceled) {
      setProfilePicFile({
        uri: result.assets[0].uri,
        name: 'profile.jpg',
        type: 'image/jpeg'
      });
      Alert.alert('Image Selected', 'Click Save Profile to upload.');
    }
  };

  const pickLessonFile = async () => {
    Alert.alert(
      "Upload File",
      "Choose file type",
      [
        {
          text: "Image",
          onPress: async () => {
            let result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ImagePicker.MediaTypeOptions.Images });
            if (!result.canceled) {
              setSelectedFile({ uri: result.assets[0].uri, name: 'lesson_image.jpg', type: 'image/jpeg' });
            }
          }
        },
        {
          text: "PDF",
          onPress: async () => {
            let result = await DocumentPicker.getDocumentAsync({ type: 'application/pdf' });
            if (!result.canceled) {
              setSelectedFile({ 
                uri: result.assets[0].uri, 
                name: result.assets[0].name, 
                type: result.assets[0].mimeType || 'application/pdf' 
              });
            }
          }
        },
        { text: "Cancel", style: "cancel" }
      ]
    );
  };

  const saveTeacherProfile = async () => {
    setSavingProfile(true);
    try {
      let finalPicUrl = profilePicUrl;
      if (profilePicFile) finalPicUrl = await uploadToCloudinary(profilePicFile);

      await updateDoc(doc(db, 'users', currentUserId), {
        bio: profileBio, social: profileSocial, profilePic: finalPicUrl
      });

      setProfilePicUrl(finalPicUrl);
      setProfilePicFile(null);
      Alert.alert('Success', 'Profile updated successfully!');
    } catch (error) {
      Alert.alert('Error', error.message);
    } finally {
      setSavingProfile(false);
    }
  };

  const uploadToCloudinary = async (file) => {
    const formData = new FormData();
    formData.append('file', {
      uri: file.uri,
      type: file.type,
      name: file.name
    });
    formData.append('upload_preset', UPLOAD_PRESET);

    const isPdf = file.type === 'application/pdf' || file.name.endsWith('.pdf');
    const resourceType = isPdf ? 'raw' : 'image';
    const uploadUrl = `https://api.cloudinary.com/v1_1/${CLOUD_NAME}/${resourceType}/upload`;

    const res = await fetch(uploadUrl, { method: 'POST', body: formData });
    const data = await res.json();
    if (!data.secure_url) throw new Error(data.error?.message || 'Upload failed');
    return data.secure_url;
  };

  const startEdit = (lesson) => {
    setLessonTitle(lesson.title);
    setLessonDesc(lesson.description);
    setLessonContent(lesson.content);
    setEditingLessonId(lesson.id);
    setSelectedFile(null); 
  };

  const cancelEdit = () => {
    setLessonTitle(''); setLessonDesc(''); setLessonContent('');
    setEditingLessonId(null); setSelectedFile(null);
  };

  // --- PUSH: Notify all students when a new lesson is published ---
  const notifyStudents = async (lessonTitle) => {
    try {
      const snap = await getDocs(collection(db, 'users'));
      const tokens = [];
      snap.forEach((doc) => {
        const d = doc.data();
        if (d.role === 'student' && d.pushToken) tokens.push(d.pushToken);
      });
      if (tokens.length > 0) {
        await sendPushNotification(tokens, '🎸 New Lesson!', lessonTitle);
      }
    } catch (e) {
      console.error('Failed to notify students:', e);
    }
  };

  const handleSaveLesson = async () => {
    if (!lessonTitle || !lessonDesc) { Alert.alert('Error', 'Please enter a title and description.'); return; }
    setUploading(true); setStatus('Saving...');
    try {
      let fileUrl = null; let fileType = null;
      if (selectedFile) { 
        fileUrl = await uploadToCloudinary(selectedFile); 
        fileType = selectedFile.type; 
      }

      const lessonData = {
        title: lessonTitle, description: lessonDesc, content: lessonContent, 
        fileUrl: fileUrl, fileType: fileType, updatedAt: new Date().toISOString()
      };

      if (editingLessonId) {
        await updateDoc(doc(db, 'lessons', editingLessonId), lessonData);
        Alert.alert('Success', 'Lesson updated!');
      } else {
        lessonData.teacherId = auth.currentUser.uid;
        lessonData.createdAt = new Date().toISOString();
        await addDoc(collection(db, 'lessons'), lessonData);
        Alert.alert('Success', 'Lesson published!');
        await notifyStudents(lessonTitle);
      }
      cancelEdit(); setStatus(''); loadMyLessons(auth.currentUser.uid);
    } catch (error) { Alert.alert('Error', error.message); }
    finally { setUploading(false); }
  };

  const loadMyLessons = async (teacherId) => {
    setLoadingMyLessons(true);
    try {
      const q = query(collection(db, 'lessons'), where('teacherId', '==', teacherId));
      const querySnapshot = await getDocs(q);
      const lessonsList = [];
      querySnapshot.forEach((doc) => lessonsList.push({ id: doc.id, ...doc.data() }));
      setMyLessons(lessonsList);
    } catch (error) { console.error(error); }
    finally { setLoadingMyLessons(false); }
  };

  const handleDeleteLesson = async (lessonId) => {
    if (editingLessonId === lessonId) cancelEdit();
    Alert.alert(
      "Delete Lesson",
      "Are you sure?",
      [
        { text: "Cancel", style: "cancel" },
        { 
          text: "Delete", 
          style: "destructive",
          onPress: async () => {
            try { await deleteDoc(doc(db, 'lessons', lessonId)); loadMyLessons(auth.currentUser.uid); } 
            catch (error) { Alert.alert('Error', 'Failed to delete.'); }
          }
        }
      ]
    );
  };

  const loadProgress = async (userId) => {
    try {
      const q = query(collection(db, 'progress'), where('userId', '==', userId));
      const querySnapshot = await getDocs(q);
      const completedIds = [];
      querySnapshot.forEach((doc) => completedIds.push(doc.data().lessonId));
      setCompletedLessonIds(completedIds);
    } catch (error) { console.error(error); }
  };

  const toggleComplete = async (lessonId) => {
    const isCompleted = completedLessonIds.includes(lessonId);
    const progressId = `${currentUserId}_${lessonId}`;
    try {
      if (isCompleted) {
        await deleteDoc(doc(db, 'progress', progressId));
        setCompletedLessonIds(prev => prev.filter(id => id !== lessonId));
      } else {
        await setDoc(doc(db, 'progress', progressId), {
          userId: currentUserId, lessonId: lessonId, completed: true, completedAt: new Date().toISOString()
        });
        setCompletedLessonIds(prev => [...prev, lessonId]);
      }
    } catch (error) { Alert.alert('Error', 'Failed to update progress.'); }
  };

  const postComment = async (lessonId) => {
    const text = commentInputs[lessonId];
    if (!text || text.trim() === '') return;
    try {
      await addDoc(collection(db, 'comments'), {
        lessonId: lessonId, userId: currentUserId, userEmail: email, text: text, createdAt: new Date().toISOString()
      });
      setCommentInputs(prev => ({ ...prev, [lessonId]: '' }));
    } catch (error) { Alert.alert('Error', 'Failed to post comment.'); }
  };

  const handleLogout = async () => {
    cancelEdit();
    await signOut(auth);
    setView('login'); setStatus(''); setEmail(''); setPassword(''); 
    setMyLessons([]); setLessons([]); setCompletedLessonIds([]);
    setComments([]); setCurrentUserId(''); setTeacherDataMap({});
  };

  if (loading) {
    return (
      <View style={[styles.screen, { justifyContent: 'center', alignItems: 'center' }]}>
        <ActivityIndicator size="large" color="#4f46e5" />
        <Text style={{ marginTop: 20, fontSize: 16, color: '#64748b' }}>Loading...</Text>
      </View>
    );
  }

  // --- LOGIN SCREEN ---
  if (view === 'login') {
    return (
      <ScrollView style={styles.screen} contentContainerStyle={styles.centerContent}>
        <View style={styles.card}>
          <Text style={styles.headerTitle}>Guitar Master</Text>
          <Text style={styles.headerSubtitle}>Sign in to continue your journey</Text>
          <TextInput style={styles.input} placeholder="Email Address" value={email} onChangeText={setEmail} autoCapitalize="none" keyboardType="email-address" />
          <TextInput style={styles.input} placeholder="Password" value={password} onChangeText={setPassword} secureTextEntry />
          {status ? <Text style={styles.errorText}>{status}</Text> : null}
          <StyledButton title="Log In" onPress={handleLogin} />
          <TouchableOpacity onPress={() => { setView('register'); setStatus(''); }} style={styles.linkContainer}>
            <Text style={styles.linkText}>Need an account? Register here</Text>
          </TouchableOpacity>
        </View>
      </ScrollView>
    );
  }

  // --- REGISTER SCREEN ---
  if (view === 'register') {
    return (
      <ScrollView style={styles.screen} contentContainerStyle={styles.centerContent}>
        <View style={styles.card}>
          <Text style={styles.headerTitle}>Create Account</Text>
          <Text style={styles.headerSubtitle}>Join the guitar community</Text>
          <TextInput style={styles.input} placeholder="Email Address" value={email} onChangeText={setEmail} autoCapitalize="none" keyboardType="email-address" />
          <TextInput style={styles.input} placeholder="Password (min 6 chars)" value={password} onChangeText={setPassword} secureTextEntry />
          <Text style={{ fontSize: 12, color: '#64748b', textAlign: 'center', marginBottom: 20 }}>
            Note: All new accounts are created as Students. Contact an admin to become a Teacher.
          </Text>
          {status ? <Text style={styles.statusText}>{status}</Text> : null}
          <StyledButton title="Create Account" onPress={handleRegister} color="#10b981" />
          <TouchableOpacity onPress={() => { setView('login'); setStatus(''); }} style={styles.linkContainer}>
            <Text style={styles.linkText}>Have an account? Log in here</Text>
          </TouchableOpacity>
        </View>
      </ScrollView>
    );
  }

  // --- TEACHER DASHBOARD ---
  if (view === 'teacher-dashboard') {
    return (
      <ScrollView style={styles.screen}>
        <View style={styles.dashboardHeader}>
          <Text style={styles.dashboardTitle}>Teacher Dashboard</Text>
          <View style={{ width: 120 }}><StyledButton title="Log Out" onPress={handleLogout} color="#ef4444" /></View>
        </View>

        <View style={styles.card}>
          <Text style={styles.sectionTitle}>My Teacher Profile</Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 20 }}>
            {profilePicUrl ? (
              <Image source={{ uri: profilePicUrl }} style={{ width: 80, height: 80, borderRadius: 40, marginRight: 15 }} />
            ) : (
              <View style={{ width: 80, height: 80, borderRadius: 40, backgroundColor: '#e2e8f0', marginRight: 15, justifyContent: 'center', alignItems: 'center' }}>
                <Text style={{ color: '#64748b', fontSize: 24 }}>?</Text>
              </View>
            )}
            <View style={{ flex: 1 }}>
              <Text style={{ fontSize: 16, fontWeight: 'bold', color: '#0f172a' }}>{email}</Text>
              <Text style={{ fontSize: 12, color: '#64748b' }}>Your public teacher identity</Text>
            </View>
          </View>

          <TextInput style={[styles.input, { height: 80 }]} placeholder="Write a short bio..." value={profileBio} onChangeText={setProfileBio} multiline />
          <TextInput style={styles.input} placeholder="Social Link / Website URL" value={profileSocial} onChangeText={setProfileSocial} autoCapitalize="none" />
          
          <Text style={styles.label}>Update Profile Picture:</Text>
          <StyledButton title="Choose Image" onPress={pickProfileImage} color="#64748b" />
          {profilePicFile && <Text style={styles.fileName}>Image selected! Click save to upload.</Text>}
          
          <StyledButton title={savingProfile ? 'Saving...' : 'Save Profile'} onPress={saveTeacherProfile} color="#4f46e5" disabled={savingProfile} />
        </View>

        <View style={styles.card}>
          <Text style={styles.sectionTitle}>{editingLessonId ? 'Edit Lesson' : 'Create New Lesson'}</Text>
          <TextInput style={styles.input} placeholder="Lesson Title" value={lessonTitle} onChangeText={setLessonTitle} />
          <TextInput style={styles.input} placeholder="Short Description" value={lessonDesc} onChangeText={setLessonDesc} />
          <TextInput style={[styles.input, { height: 60 }]} placeholder="Paste YouTube Link here (Optional)" value={lessonContent} onChangeText={setLessonContent} multiline />
          
          <Text style={styles.label}>Or Upload a File:</Text>
          <StyledButton title="Attach Image or PDF" onPress={pickLessonFile} color="#64748b" />
          {selectedFile && <Text style={styles.fileName}>File selected: {selectedFile.name}</Text>}
          
          {status ? <Text style={styles.statusText}>{status}</Text> : null}
          <StyledButton title={uploading ? 'Uploading...' : (editingLessonId ? 'Update Lesson' : 'Publish Lesson')} onPress={handleSaveLesson} color={editingLessonId ? '#f59e0b' : '#10b981'} disabled={uploading} />
          {editingLessonId ? (
            <TouchableOpacity onPress={cancelEdit} style={{ marginTop: 15, alignItems: 'center' }}>
              <Text style={{ color: '#64748b', fontSize: 14, fontWeight: '600' }}>Cancel Editing</Text>
            </TouchableOpacity>
          ) : null}
        </View>

        <Text style={styles.sectionTitleOutside}>My Published Lessons</Text>
        {loadingMyLessons ? (
          <ActivityIndicator size="large" color="#4f46e5" style={{ marginTop: 20 }} />
        ) : (
          myLessons.map((lesson) => (
            <View key={lesson.id} style={styles.lessonCard}>
              <Text style={styles.lessonTitle}>{lesson.title}</Text>
              <Text style={styles.lessonDesc}>{lesson.description}</Text>
              <View style={styles.actionRow}>
                <View style={{ flex: 1, marginRight: 10 }}><StyledButton title="Edit" onPress={() => startEdit(lesson)} color="#f59e0b" /></View>
                <View style={{ flex: 1 }}><StyledButton title="Delete" onPress={() => handleDeleteLesson(lesson.id)} color="#ef4444" /></View>
              </View>
            </View>
          ))
        )}
        {myLessons.length === 0 && !loadingMyLessons ? <Text style={styles.emptyText}>You haven't published any lessons yet.</Text> : null}
      </ScrollView>
    );
  }

  // --- STUDENT DASHBOARD ---
  return (
    <ScrollView style={styles.screen}>
      <View style={styles.dashboardHeader}>
        <Text style={styles.dashboardTitle}>Student Dashboard</Text>
        <View style={{ width: 120 }}><StyledButton title="Log Out" onPress={handleLogout} color="#ef4444" /></View>
      </View>
      <Text style={styles.sectionTitleOutside}>Available Lessons</Text>
      {loadingLessons ? (
        <ActivityIndicator size="large" color="#4f46e5" style={{ marginTop: 20 }} />
      ) : (
        lessons.map((lesson) => {
          const videoId = getYouTubeId(lesson.content);
          const isCompleted = completedLessonIds.includes(lesson.id);
          const lessonComments = comments.filter(c => c.lessonId === lesson.id);
          const teacher = teacherDataMap[lesson.teacherId] || {};
          const teacherName = teacher.email ? teacher.email.split('@')[0] : 'Unknown Teacher';
          
          return (
            <View key={lesson.id} style={styles.lessonCard}>
              <View style={styles.teacherHeader}>
                {teacher.profilePic ? (
                  <Image source={{ uri: teacher.profilePic }} style={styles.teacherAvatar} />
                ) : (
                  <View style={styles.teacherAvatarPlaceholder}>
                    <Text style={{ color: '#fff', fontWeight: 'bold' }}>{teacherName.charAt(0).toUpperCase()}</Text>
                  </View>
                )}
                <View style={{ flex: 1, marginLeft: 12 }}>
                  <Text style={styles.teacherName}>Taught by {teacherName}</Text>
                  {teacher.bio ? <Text style={styles.teacherBio}>"{teacher.bio}"</Text> : null}
                  {teacher.social ? (
                    <Text onPress={() => Linking.openURL(teacher.social)} style={styles.teacherLink}>🔗 Visit Teacher's Site</Text>
                  ) : null}
                </View>
              </View>

              <Text style={styles.lessonTitle}>{lesson.title}</Text>
              <Text style={styles.lessonDesc}>{lesson.description}</Text>
              
              {videoId ? (
                <WebView
                  source={{ uri: `https://www.youtube.com/embed/${videoId}` }}
                  style={{ width: '100%', height: 220, borderRadius: 8, marginTop: 15, marginBottom: 15, backgroundColor: '#000' }}
                />
              ) : null}

              {lesson.fileType && lesson.fileType.startsWith('image/') ? (
                <Image source={{ uri: lesson.fileUrl }} style={{ width: '100%', height: 200, borderRadius: 8, marginTop: 15, marginBottom: 15, resizeMode: 'cover' }} />
              ) : null}

              {lesson.fileType === 'application/pdf' && lesson.fileUrl ? (
                <TouchableOpacity onPress={() => Linking.openURL(lesson.fileUrl)} style={styles.pdfButton}>
                  <Text style={{ color: '#fff', fontWeight: '700' }}>📄 View / Download PDF</Text>
                </TouchableOpacity>
              ) : null}

              {!videoId && !lesson.fileUrl && lesson.content ? <Text style={styles.lessonContent}>Content: {lesson.content}</Text> : null}

              <StyledButton title={isCompleted ? "Completed ✓" : "Mark as Complete"} onPress={() => toggleComplete(lesson.id)} color={isCompleted ? "#10b981" : "#4f46e5"} />

              <View style={styles.commentsContainer}>
                <Text style={styles.commentsHeader}>Discussion ({lessonComments.length})</Text>
                {lessonComments.map((comment) => (
                  <View key={comment.id} style={styles.commentItem}>
                    <Text style={styles.commentUser}>{comment.userEmail.split('@')[0]}</Text>
                    <Text style={styles.commentText}>{comment.text}</Text>
                  </View>
                ))}
                <View style={styles.commentInputRow}>
                  <TextInput style={styles.commentInput} placeholder="Write a comment..." value={commentInputs[lesson.id] || ''} onChangeText={(text) => setCommentInputs(prev => ({ ...prev, [lesson.id]: text }))} />
                  <TouchableOpacity onPress={() => postComment(lesson.id)} style={styles.smallPostButton} activeOpacity={0.8}>
                    <Text style={styles.smallPostButtonText}>Post</Text>
                  </TouchableOpacity>
                </View>
              </View>
            </View>
          );
        })
      )}
      {lessons.length === 0 && !loadingLessons ? <Text style={styles.emptyText}>No lessons available yet.</Text> : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#f8fafc' },
  centerContent: { flexGrow: 1, justifyContent: 'center', padding: 20 },
  dashboardHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', padding: 20, paddingTop: 50, backgroundColor: '#fff', borderBottomWidth: 1, borderBottomColor: '#e2e8f0' },
  dashboardTitle: { fontSize: 22, fontWeight: 'bold', color: '#0f172a' },
  card: { width: '100%', maxWidth: 500, alignSelf: 'center', backgroundColor: '#ffffff', borderRadius: 16, padding: 30, marginBottom: 20, shadowColor: '#000', shadowOffset: { width: 0, height: 4 }, shadowOpacity: 0.05, shadowRadius: 10, elevation: 3, borderWidth: 1, borderColor: '#f1f5f9' },
  lessonCard: { width: '100%', maxWidth: 600, alignSelf: 'center', backgroundColor: '#ffffff', borderRadius: 16, padding: 24, marginBottom: 20, shadowColor: '#000', shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.05, shadowRadius: 8, elevation: 2, borderWidth: 1, borderColor: '#f1f5f9' },
  headerTitle: { fontSize: 28, fontWeight: '800', textAlign: 'center', marginBottom: 8, color: '#0f172a' },
  headerSubtitle: { fontSize: 16, textAlign: 'center', marginBottom: 30, color: '#64748b' },
  sectionTitle: { fontSize: 20, fontWeight: 'bold', marginBottom: 20, color: '#0f172a' },
  sectionTitleOutside: { fontSize: 20, fontWeight: 'bold', marginHorizontal: 20, marginTop: 30, marginBottom: 15, color: '#0f172a' },
  lessonTitle: { fontSize: 20, fontWeight: 'bold', marginBottom: 8, color: '#0f172a', marginTop: 15 },
  lessonDesc: { fontSize: 15, marginBottom: 10, color: '#475569', lineHeight: 22 },
  lessonContent: { fontSize: 14, color: '#64748b', fontStyle: 'italic', marginTop: 10 },
  label: { fontSize: 14, fontWeight: 'bold', marginBottom: 12, color: '#475569', textTransform: 'uppercase', letterSpacing: 0.5 },
  statusText: { marginTop: 15, fontSize: 14, color: '#64748b', textAlign: 'center' },
  errorText: { marginTop: 10, fontSize: 14, color: '#ef4444', textAlign: 'center', marginBottom: 10 },
  emptyText: { textAlign: 'center', color: '#94a3b8', fontSize: 16, marginTop: 40 },
  input: { width: '100%', height: 52, backgroundColor: '#f8fafc', borderWidth: 1, borderColor: '#e2e8f0', borderRadius: 10, paddingHorizontal: 16, marginBottom: 16, fontSize: 16, color: '#0f172a' },
  button: { width: '100%', height: 52, borderRadius: 10, justifyContent: 'center', alignItems: 'center', marginTop: 10, shadowColor: '#000', shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.1, shadowRadius: 4, elevation: 2 },
  buttonText: { fontSize: 16, fontWeight: 'bold', color: '#ffffff' },
  linkContainer: { marginTop: 24, alignItems: 'center' },
  linkText: { color: '#4f46e5', fontSize: 15, fontWeight: '600' },
  actionRow: { flexDirection: 'row', marginTop: 15 },
  commentsContainer: { marginTop: 25, borderTopWidth: 1, borderTopColor: '#e2e8f0', paddingTop: 20 },
  commentsHeader: { fontSize: 16, fontWeight: 'bold', color: '#0f172a', marginBottom: 15 },
  commentItem: { backgroundColor: '#f8fafc', padding: 12, borderRadius: 8, marginBottom: 10, borderWidth: 1, borderColor: '#f1f5f9' },
  commentUser: { fontSize: 12, fontWeight: 'bold', color: '#4f46e5', marginBottom: 4, textTransform: 'capitalize' },
  commentText: { fontSize: 14, color: '#334155', lineHeight: 20 },
  commentInputRow: { flexDirection: 'row', marginTop: 10, alignItems: 'center' },
  commentInput: { flex: 1, height: 44, backgroundColor: '#f8fafc', borderWidth: 1, borderColor: '#e2e8f0', borderRadius: 8, paddingHorizontal: 12, fontSize: 14, marginRight: 10 },
  smallPostButton: { backgroundColor: '#4f46e5', paddingHorizontal: 16, paddingVertical: 10, borderRadius: 8, justifyContent: 'center', alignItems: 'center', marginLeft: 10 },
  smallPostButtonText: { color: '#ffffff', fontSize: 14, fontWeight: '600' },
  fileInput: { width: '100%', marginBottom: 15, padding: 10, backgroundColor: '#f8fafc', borderRadius: 8, borderWidth: 1, borderColor: '#e2e8f0' },
  fileName: { fontSize: 12, color: '#4f46e5', marginBottom: 15, fontWeight: '600' },
  pdfButton: { display: 'flex', textAlign: 'center', marginVertical: 15, padding: 12, backgroundColor: '#4f46e5', borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
  teacherHeader: { flexDirection: 'row', alignItems: 'center', marginBottom: 15, paddingBottom: 15, borderBottomWidth: 1, borderBottomColor: '#f1f5f9' },
  teacherAvatar: { width: 50, height: 50, borderRadius: 25 },
  teacherAvatarPlaceholder: { width: 50, height: 50, borderRadius: 25, backgroundColor: '#4f46e5', justifyContent: 'center', alignItems: 'center' },
  teacherName: { fontSize: 14, fontWeight: 'bold', color: '#0f172a' },
  teacherBio: { fontSize: 12, color: '#64748b', fontStyle: 'italic', marginTop: 2 },
  teacherLink: { fontSize: 12, color: '#4f46e5', fontWeight: '600', marginTop: 2 }
});