const express = require('express');
const cors = require('cors');
const { MongoClient, ServerApiVersion, ObjectId } = require('mongodb');
require('dotenv').config();
const jwt = require('jsonwebtoken');
const stripe = require('stripe')(process.env.STRIPE_SECRET_KEY);

const app = express();
const port = process.env.PORT || 5000;

app.use(cors());
app.use(express.json());

const uri = `mongodb+srv://${process.env.DB_USER}:${process.env.DB_PASS}@cluster0.lsegevi.mongodb.net/?retryWrites=true&w=majority&appName=Cluster0`;

const client = new MongoClient(uri, {
  serverApi: {
    version: ServerApiVersion.v1,
    strict: true,
    deprecationErrors: true,
  }
});

async function run() {
  try {
    await client.connect();
    console.log("Connected to MongoDB!");

    const usersCollection = client.db('newspaper-db').collection('users');
    const articlesCollection = client.db('newspaper-db').collection('articles');
    const publishersCollection = client.db('newspaper-db').collection('publishers');

    const verifyToken = (req, res, next) => {
      if (!req.headers.authorization) {
        return res.status(401).send({ message: 'Unauthorized' });
      }
      const token = req.headers.authorization.split(' ')[1];
      jwt.verify(token, process.env.JWT_SECRET, (err, decoded) => {
        if (err) return res.status(401).send({ message: 'Unauthorized' });
        req.decoded = decoded;
        next();
      });
    };

    const verifyAdmin = async (req, res, next) => {
      const email = req.decoded.email;
      const user = await usersCollection.findOne({ email });
      if (user?.role !== 'admin') {
        return res.status(403).send({ message: 'Forbidden' });
      }
      next();
    };

    app.post('/jwt', async (req, res) => {
      const user = req.body;
      const token = jwt.sign(user, process.env.JWT_SECRET, { expiresIn: '7d' });
      res.send({ token });
    });

    app.post('/users', async (req, res) => {
      const user = req.body;
      const query = { email: user.email };
      const existingUser = await usersCollection.findOne(query);
      if (existingUser) return res.send({ message: 'User already exists' });
      const result = await usersCollection.insertOne(user);
      res.send(result);
    });

    app.get('/users', verifyToken, async (req, res) => {
      const result = await usersCollection.find().toArray();
      res.send(result);
    });

    app.get('/users/admin/:email', verifyToken, async (req, res) => {
      const email = req.params.email;
      const user = await usersCollection.findOne({ email });
      res.send({ admin: user?.role === 'admin' });
    });

    app.patch('/users/admin/:id', verifyToken, verifyAdmin, async (req, res) => {
      const id = req.params.id;
      const result = await usersCollection.updateOne(
        { _id: new ObjectId(id) },
        { $set: { role: 'admin' } }
      );
      res.send(result);
    });

    app.patch('/users/premium', verifyToken, async (req, res) => {
      const { email, premiumTaken } = req.body;
      const result = await usersCollection.updateOne(
        { email },
        { $set: { premiumTaken } }
      );
      res.send(result);
    });

    app.get('/articles', async (req, res) => {
      const { publisher, tags, search } = req.query;
      let query = { status: 'approved' };
      if (publisher) query.publisher = publisher;
      if (tags) query.tags = { $in: [tags] };
      if (search) query.title = { $regex: search, $options: 'i' };
      const result = await articlesCollection.find(query).toArray();
      res.send(result);
    });

    app.get('/articles/all', verifyToken, verifyAdmin, async (req, res) => {
      const result = await articlesCollection.find().toArray();
      res.send(result);
    });

    app.get('/articles/my', verifyToken, async (req, res) => {
      const email = req.query.email;
      const result = await articlesCollection.find({ authorEmail: email }).toArray();
      res.send(result);
    });

    app.get('/articles/:id', async (req, res) => {
      const id = req.params.id;
      const result = await articlesCollection.findOne({ _id: new ObjectId(id) });
      res.send(result);
    });

    app.post('/articles', verifyToken, async (req, res) => {
      const article = req.body;
      const email = article.authorEmail;
      const user = await usersCollection.findOne({ email });
      const isPremium = user?.premiumTaken && new Date() < new Date(user.premiumTaken);
      if (!isPremium) {
        const existing = await articlesCollection.findOne({ authorEmail: email });
        if (existing) {
          return res.status(403).send({ message: 'Normal users can only post 1 article' });
        }
      }
      article.views = 0;
      article.status = 'pending';
      article.isPremium = false;
      article.createdAt = new Date();
      const result = await articlesCollection.insertOne(article);
      res.send(result);
    });

    app.patch('/articles/:id', verifyToken, async (req, res) => {
      const id = req.params.id;
      const update = req.body;
      const result = await articlesCollection.updateOne(
        { _id: new ObjectId(id) },
        { $set: update }
      );
      res.send(result);
    });

    app.patch('/articles/view/:id', async (req, res) => {
      const id = req.params.id;
      const result = await articlesCollection.updateOne(
        { _id: new ObjectId(id) },
        { $inc: { views: 1 } }
      );
      res.send(result);
    });

    app.delete('/articles/:id', verifyToken, async (req, res) => {
      const id = req.params.id;
      const result = await articlesCollection.deleteOne({ _id: new ObjectId(id) });
      res.send(result);
    });

    app.get('/trending-articles', async (req, res) => {
      const result = await articlesCollection
        .find({ status: 'approved' })
        .sort({ views: -1 })
        .limit(6)
        .toArray();
      res.send(result);
    });

    app.get('/premium-articles', async (req, res) => {
      const result = await articlesCollection
        .find({ status: 'approved', isPremium: true })
        .toArray();
      res.send(result);
    });

    app.get('/publishers', async (req, res) => {
      const result = await publishersCollection.find().toArray();
      res.send(result);
    });

    app.post('/publishers', verifyToken, verifyAdmin, async (req, res) => {
      const publisher = req.body;
      const result = await publishersCollection.insertOne(publisher);
      res.send(result);
    });

    app.get('/statistics', async (req, res) => {
      const totalUsers = await usersCollection.countDocuments();
      const premiumUsers = await usersCollection.countDocuments({
        premiumTaken: { $ne: null }
      });
      const normalUsers = totalUsers - premiumUsers;
      res.send({ totalUsers, premiumUsers, normalUsers });
    });

    app.post('/create-payment-intent', verifyToken, async (req, res) => {
      const { price } = req.body;
      const amount = parseInt(price * 100);
      const paymentIntent = await stripe.paymentIntents.create({
        amount,
        currency: 'usd',
        payment_method_types: ['card']
      });
      res.send({ clientSecret: paymentIntent.client_secret });
    });

  } catch (err) {
    console.error(err);
  }
}

run();

app.get('/', (req, res) => {
  res.send('Newspaper server is running');
});

app.listen(port, () => {
  console.log(`Server running on port ${port}`);
});